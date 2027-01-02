// Sign-in with Google (refonte du kit, 272; CPT-071 to CPT-074): off unless both of its
// credentials are set, linked only by an address Google verified, never a trusted provider, and
// keeping from Google nothing but its account id and the address.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  authRateLimit,
  getAuthOptions,
  placeholderSenders,
} from '../src/modules/accounts/adapters/better-auth/auth'
import {
  blankOAuthTokens,
  googleCredentials,
  googleUserInfo,
  isGoogleEnabled,
  missingGoogleVariable,
} from '../src/modules/accounts/adapters/better-auth/google'
import { googleErrorCallback, providerFailureOf } from '../src/modules/accounts/paths'

/** An unsigned JWT with this payload, as Google's token endpoint returns one (signature unused). */
function jwt(payload: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${part({ alg: 'RS256', typ: 'JWT' })}.${part(payload)}.sig`
}

const present = <T>(value: T | null | undefined): T => {
  assert.ok(value !== null && value !== undefined)
  return value
}

/** The options read `DATABASE_URL` for their pool, which never connects here. */
function optionsWith(env: Record<string, string>) {
  process.env['DATABASE_URL'] ||= 'postgresql://unit:unit@127.0.0.1:1/unit_test'
  return getAuthOptions(placeholderSenders, 'http://site.test', { env })
}

void test('Google is off without both credentials', () => {
  for (const env of [{}, { GOOGLE_CLIENT_ID: 'id' }, { GOOGLE_CLIENT_SECRET: 's' }]) {
    assert.equal(googleCredentials(env), undefined)
    assert.equal(isGoogleEnabled(env), false)
    const options = optionsWith(env) as { socialProviders?: { google?: unknown } }
    assert.equal(options.socialProviders?.google, undefined)
  }
  assert.equal(missingGoogleVariable({}), undefined)
  assert.equal(missingGoogleVariable({ GOOGLE_CLIENT_ID: 'id' }), 'GOOGLE_CLIENT_SECRET')
  assert.equal(missingGoogleVariable({ GOOGLE_CLIENT_SECRET: 's' }), 'GOOGLE_CLIENT_ID')
  assert.equal(
    missingGoogleVariable({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's' }),
    undefined,
  )
})

void test('Google is on with both credentials, choosing the account each time', () => {
  const env = { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's' }
  assert.deepEqual(googleCredentials(env), { clientId: 'id', clientSecret: 's' })
  assert.equal(isGoogleEnabled(env), true)
  const options = optionsWith(env) as {
    socialProviders?: { google?: { prompt?: string; disableIdTokenSignIn?: boolean } }
  }
  const google = present(options.socialProviders?.google)
  assert.equal(google.prompt, 'select_account')
  // The web signs in by Google's page; no client hands the server an id token of its own.
  assert.equal(google.disableIdTokenSignIn, true)
})

void test('CPT-072: Google is never a trusted provider, linking stays on', () => {
  const options = optionsWith({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's' }) as {
    account?: { accountLinking?: { enabled?: boolean; trustedProviders?: unknown } }
  }
  assert.equal(options.account?.accountLinking?.trustedProviders, undefined)
  assert.notEqual(options.account?.accountLinking?.enabled, false)
  // In Better Auth 1.7.25 a trusted provider skips the check that the address is verified: no
  // file of the module may name one.
  for (const file of [
    'src/modules/accounts/adapters/better-auth/auth.ts',
    'src/modules/accounts/adapters/better-auth/google.ts',
  ])
    assert.doesNotMatch(
      readFileSync(file, 'utf8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, ''),
      /trustedProviders/,
    )
})

void test('CPT-072: googleUserInfo refuses an address Google did not verify', async () => {
  const profile = { sub: 'g-1', email: 'ada@example.test' }
  assert.equal(await googleUserInfo({ idToken: jwt({ ...profile, email_verified: false }) }), null)
  assert.equal(await googleUserInfo({ idToken: jwt(profile) }), null)
  assert.equal(await googleUserInfo({ idToken: jwt({ ...profile, email_verified: 'true' }) }), null)
  assert.equal(await googleUserInfo({ accessToken: 'a' }), null)
  assert.equal(await googleUserInfo({ idToken: jwt({ sub: 'g-1', email_verified: true }) }), null)
  assert.equal(await googleUserInfo({ idToken: 'not-a-jwt' }), null)
  const info = present(await googleUserInfo({ idToken: jwt({ ...profile, email_verified: true }) }))
  assert.equal(info.user.email, 'ada@example.test')
  assert.equal(info.data.sub, 'g-1')
  assert.equal('id' in info.user, false)
  assert.equal(info.user.emailVerified, true)
})

void test('CPT-074: googleUserInfo keeps neither the name nor the picture', async () => {
  const idToken = jwt({
    sub: 'g-1',
    email: 'ada@example.test',
    email_verified: true,
    name: 'Ada',
    given_name: 'Ada',
    family_name: 'Lovelace',
    picture: 'https://example.test/ada.png',
  })
  const info = present(await googleUserInfo({ idToken }))
  assert.equal(info.user.name, '')
  assert.equal('image' in info.user, false)
  assert.doesNotMatch(JSON.stringify(info), /Ada|Lovelace|ada\.png/)
})

void test('CPT-074: the OAuth tokens are never kept', async () => {
  const account = {
    providerId: 'google',
    accountId: 'g-1',
    accessToken: 'a',
    refreshToken: 'r',
    idToken: 'i',
    accessTokenExpiresAt: new Date(),
    refreshTokenExpiresAt: new Date(),
  }
  for (const hook of [blankOAuthTokens.create.before, blankOAuthTokens.update.before]) {
    const { data } = await hook(account)
    assert.equal(data.providerId, 'google')
    assert.equal(data.accountId, 'g-1')
    for (const key of [
      'accessToken',
      'refreshToken',
      'idToken',
      'accessTokenExpiresAt',
      'refreshTokenExpiresAt',
    ] as const)
      assert.equal(data[key], null)
  }
  const options = optionsWith({}) as {
    databaseHooks?: {
      account?: {
        create: { before: (row: typeof account) => Promise<{ data: Record<string, unknown> }> }
        update: unknown
      }
      user?: unknown
    }
  }
  const hooks = present(options.databaseHooks)
  // The account hooks blank the tokens on both ways (create first asks MOD-020, K2 of doc 71).
  const accountHooks = present(hooks.account)
  assert.equal(accountHooks.update, blankOAuthTokens.update)
  const { data } = await accountHooks.create.before(account)
  assert.equal(data['accessToken'], null)
  assert.ok(hooks.user, 'the hooks of a new user stay')
})

void test('CPT-071: a failed Google sign-in comes back to the sign-in page, which tells it', () => {
  const back = new URL(googleErrorCallback('fr', '/fr/compte'), 'http://site.test')
  assert.equal(back.pathname, '/fr/compte/connexion')
  assert.equal(back.searchParams.get('echec'), 'google')
  assert.equal(back.searchParams.get('retour'), '/fr/compte')
  assert.equal(providerFailureOf('google'), 'google')
  assert.equal(providerFailureOf('github'), null)
  assert.equal(providerFailureOf(undefined), null)
  assert.equal(providerFailureOf('https://evil.test'), null)
})

void test('CPT-031: a whole venue behind one wifi can start its Google sign-ins', () => {
  const rules = authRateLimit({ NODE_ENV: 'production' }).customRules as Record<string, unknown>
  // Better Auth's own rule for /sign-in/* is 3 in 10 seconds per network address: a vernissage
  // would wait. One a second per address, still far from anything that costs (no email is sent).
  assert.deepEqual(rules['/sign-in/social'], { window: 60, max: 60 })
})

void test('CPT-071: the app’s native Google sheet is accepted only once the app’s clients are set', () => {
  const web = { GOOGLE_CLIENT_ID: 'web', GOOGLE_CLIENT_SECRET: 's' }
  interface Google {
    clientId?: unknown
    disableIdTokenSignIn?: boolean
  }
  const google = (env: Record<string, string>) =>
    present((optionsWith(env) as { socialProviders?: { google?: Google } }).socialProviders?.google)
  assert.equal(google(web).disableIdTokenSignIn, true)
  assert.equal(google(web).clientId, 'web')
  const app = google({ ...web, GOOGLE_IOS_CLIENT_ID: 'ios', GOOGLE_ANDROID_CLIENT_ID: 'android' })
  assert.equal(app.disableIdTokenSignIn, false)
  // The web client first (Google's page uses it); a token made for any of the site's own clients.
  assert.deepEqual(app.clientId, ['web', 'ios', 'android'])
  assert.deepEqual(google({ ...web, GOOGLE_IOS_CLIENT_ID: 'ios' }).clientId, ['web', 'ios'])
})
