// Sign-in with Apple (refonte du kit, 272; CPT-071 to CPT-074): off unless its four variables are
// set, linked only by an address Apple verified, never a trusted provider, keeping from Apple
// nothing but its account id and the address; its client secret is a short-lived signed token.
import assert from 'node:assert/strict'
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import { test } from 'node:test'
import {
  getAuthOptions,
  placeholderSenders,
} from '../src/modules/accounts/adapters/better-auth/auth'
import {
  APPLE_SECRET_DAYS,
  appleClientSecret,
  appleCredentials,
  appleUserInfo,
  isAppleEnabled,
  isRelayAddress,
  missingAppleVariables,
} from '../src/modules/accounts/adapters/better-auth/apple'
import { providerErrorCallback, providerFailureOf } from '../src/modules/accounts/paths'

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
const env = {
  APPLE_CLIENT_ID: 'com.example.site',
  APPLE_TEAM_ID: 'TEAM123456',
  APPLE_KEY_ID: 'KEY1234567',
  APPLE_PRIVATE_KEY: pem,
}

function jwt(payload: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${part({ alg: 'RS256', kid: 'k' })}.${part(payload)}.sig`
}

const present = <T>(value: T | null | undefined): T => {
  assert.ok(value !== null && value !== undefined)
  return value
}

function optionsWith(variables: Record<string, string>) {
  process.env['DATABASE_URL'] ||= 'postgresql://unit:unit@127.0.0.1:1/unit_test'
  return getAuthOptions(placeholderSenders, 'http://site.test', { env: variables }) as {
    socialProviders: { apple?: { clientId?: string; clientSecret?: string } }
    trustedOrigins?: string[]
  }
}

void test('Apple is off without its four variables, and says which are missing', () => {
  for (const missing of Object.keys(env)) {
    const partial = Object.fromEntries(Object.entries(env).filter(([key]) => key !== missing))
    assert.equal(appleCredentials(partial), undefined)
    assert.equal(isAppleEnabled(partial), false)
    assert.equal(optionsWith(partial).socialProviders.apple, undefined)
    assert.deepEqual(missingAppleVariables(partial), [missing])
  }
  assert.deepEqual(missingAppleVariables({}), [])
  assert.deepEqual(missingAppleVariables(env), [])
})

void test('Apple is on with them, with a client secret made from its key', () => {
  assert.equal(isAppleEnabled(env), true)
  const options = optionsWith(env)
  const apple = present(options.socialProviders.apple)
  assert.equal(apple.clientId, 'com.example.site')
  assert.match(present(apple.clientSecret), /^[\w-]+\.[\w-]+\.[\w-]+$/)
  // Apple answers by a form posted from its own origin.
  assert.ok(options.trustedOrigins?.includes('https://appleid.apple.com'))
  // Google keeps its place beside it.
  const both = optionsWith({ ...env, GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 's' }) as {
    socialProviders: Record<string, unknown>
  }
  assert.deepEqual(Object.keys(both.socialProviders).sort(), ['apple', 'google'])
})

void test('the client secret is the token Apple asks for, signed with the key, for 150 days, under Apple’s six months', () => {
  const now = new Date('2026-12-24T12:00:00Z')
  const secret = appleClientSecret(present(appleCredentials(env)), now)
  const [header, payload, signature] = secret.split('.') as [string, string, string]
  const read = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString()) as unknown
  assert.deepEqual(read(header), { alg: 'ES256', kid: 'KEY1234567' })
  const iat = Math.floor(now.getTime() / 1000)
  assert.deepEqual(read(payload), {
    iss: 'TEAM123456',
    iat,
    exp: iat + APPLE_SECRET_DAYS * 24 * 3600,
    aud: 'https://appleid.apple.com',
    sub: 'com.example.site',
  })
  const signed = Buffer.from(`${header}.${payload}`)
  const raw = Buffer.from(signature, 'base64url')
  assert.equal(raw.length, 64, 'ES256: r and s, 32 bytes each')
  assert.ok(
    verify('sha256', signed, { key: createPublicKey(privateKey), dsaEncoding: 'ieee-p1363' }, raw),
  )
})

void test('a key pasted with escaped line breaks still signs', () => {
  const escaped = { ...env, APPLE_PRIVATE_KEY: pem.replaceAll('\n', '\\n') }
  assert.ok(appleClientSecret(present(appleCredentials(escaped)), new Date()))
})

void test('CPT-072: appleUserInfo refuses an address Apple did not verify', async () => {
  const profile = { sub: 'a-1', email: 'ada@example.test' }
  assert.equal(await appleUserInfo({ idToken: jwt({ ...profile, email_verified: false }) }), null)
  assert.equal(await appleUserInfo({ idToken: jwt({ ...profile, email_verified: 'false' }) }), null)
  assert.equal(await appleUserInfo({ idToken: jwt(profile) }), null)
  assert.equal(await appleUserInfo({ idToken: jwt({ sub: 'a-1', email_verified: true }) }), null)
  assert.equal(await appleUserInfo({ accessToken: 'a' }), null)
  // Apple writes the flag as text as often as not.
  for (const verified of [true, 'true']) {
    const info = present(
      await appleUserInfo({ idToken: jwt({ ...profile, email_verified: verified }) }),
    )
    assert.equal(info.user.email, 'ada@example.test')
    assert.equal(info.user.emailVerified, true)
    assert.equal(info.data.sub, 'a-1')
  }
})

void test('CPT-074: appleUserInfo keeps no name, even the one Apple gives the first time', async () => {
  const info = present(
    await appleUserInfo({
      idToken: jwt({ sub: 'a-1', email: 'ada@example.test', email_verified: 'true' }),
      user: { name: { firstName: 'Ada', lastName: 'Lovelace' }, email: 'ada@example.test' },
    } as Parameters<typeof appleUserInfo>[0]),
  )
  assert.equal(info.user.name, '')
  assert.doesNotMatch(JSON.stringify(info), /Ada|Lovelace/)
})

void test('CPT-073: the relay addresses of Apple are told apart', () => {
  assert.equal(isRelayAddress('x7k2@privaterelay.appleid.com'), true)
  assert.equal(isRelayAddress('X7K2@PrivateRelay.AppleID.com'), true)
  assert.equal(isRelayAddress('ada@icloud.com'), false)
  assert.equal(isRelayAddress('ada@privaterelay.appleid.com.evil.test'), false)
})

void test('CPT-071: a failed Apple sign-in comes back to the sign-in page, which tells it', () => {
  const back = new URL(providerErrorCallback('fr', 'apple', '/fr/compte'), 'http://site.test')
  assert.equal(back.pathname, '/fr/compte/connexion')
  assert.equal(back.searchParams.get('echec'), 'apple')
  assert.equal(providerFailureOf('apple'), 'apple')
})

void test('CPT-071: the app’s native Apple sheet is accepted only once the app’s bundle is set', () => {
  interface Apple {
    audience?: unknown
    disableIdTokenSignIn?: boolean
  }
  const apple = (variables: Record<string, string>) =>
    present((optionsWith(variables).socialProviders as { apple?: Apple }).apple)
  assert.equal(apple(env).disableIdTokenSignIn, true)
  const app = apple({ ...env, APPLE_APP_BUNDLE_ID: 'com.example.app' })
  assert.equal(app.disableIdTokenSignIn, false)
  // A token made for the site (its Services ID) or for its iPhone app (its bundle).
  assert.deepEqual(app.audience, ['com.example.site', 'com.example.app'])
})
