import assert from 'node:assert/strict'
import { createHmac, generateKeyPairSync, sign as rsaSign, type KeyObject } from 'node:crypto'
import { test } from 'node:test'
import { githubOidcVerifier } from '../src/modules/decks/adapters/github/oidc'

const ISSUER = 'https://token.actions.githubusercontent.com'
const AUDIENCE = 'https://engrami.test'
const kid = 'test-key-1'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const other = generateKeyPairSync('rsa', { modulusLength: 2048 })
const publicJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }
const jwks = { keys: [publicJwk] }

const NOW_MS = 1_800_000_000_000
const nowSec = NOW_MS / 1000

const b64 = (value: unknown) =>
  Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url')

/** A compact JWS: RS256 with `key`, HS256 with the public key's PEM as the secret, else unsigned. */
const sign = (header: Record<string, unknown>, payload: unknown, key: KeyObject = privateKey) => {
  const data = `${b64(header)}.${b64(payload)}`
  if (header['alg'] === 'none') return `${data}.`
  if (header['alg'] === 'HS256') {
    const secret = publicKey.export({ format: 'pem', type: 'spki' })
    return `${data}.${createHmac('sha256', secret).update(data).digest('base64url')}`
  }
  return `${data}.${rsaSign('RSA-SHA256', Buffer.from(data), key).toString('base64url')}`
}

/** GitHub's documented token header shape: typ, alg, x5t (a thumbprint), kid. */
const goodHeader = { typ: 'JWT', alg: 'RS256', x5t: 'dGVzdC10aHVtYnByaW50', kid }
const goodPayload = {
  iss: ISSUER,
  aud: AUDIENCE,
  exp: nowSec + 300,
  nbf: nowSec - 5,
  iat: nowSec - 5,
  repository: 'octo-author/verbs-deck',
  jti: 'jti-1',
}

const verifier = (options: { fetchJwks?: () => Promise<unknown>; now?: () => number } = {}) =>
  githubOidcVerifier({
    audience: AUDIENCE,
    fetchJwks: options.fetchJwks ?? (async () => jwks),
    now: options.now ?? (() => NOW_MS),
  })

const reasonOf = async (v: ReturnType<typeof verifier>, jwt: string) => {
  const result = await v.verify(jwt)
  return result.ok ? 'ok' : result.reason
}

void test('accepts a token signed by a JWKS key, for the audience, in time', async () => {
  const result = await verifier().verify(sign(goodHeader, goodPayload))
  assert.deepEqual(result, { ok: true, payload: goodPayload })
})

void test('accepts GitHub’s header shape, with an x5t thumbprint (or x5t#S256)', async () => {
  const v = verifier()
  assert.ok(Object.hasOwn(goodHeader, 'x5t'))
  assert.equal(await reasonOf(v, sign(goodHeader, goodPayload)), 'ok')
  const s256 = { ...goodHeader, 'x5t#S256': 'dGVzdC10aHVtYnByaW50LXNoYTI1Ng' }
  assert.equal(await reasonOf(v, sign(s256, goodPayload)), 'ok')
})

void test('accepts an aud array that contains the audience', async () => {
  const jwt = sign(goodHeader, { ...goodPayload, aud: ['other', AUDIENCE] })
  assert.equal(await reasonOf(verifier(), jwt), 'ok')
})

void test('refuses alg none, HS256 and a header jwk', async () => {
  for (const header of [
    { alg: 'none', kid },
    { alg: 'HS256', kid },
    { alg: 'RS256', kid, jwk: publicJwk },
  ]) {
    assert.equal(await reasonOf(verifier(), sign(header, goodPayload)), 'signature')
  }
})

void test('refuses jku, x5u, x5c and crit headers, other algs and a missing kid', async () => {
  for (const header of [
    { ...goodHeader, jku: 'https://attacker.test/jwks' },
    { ...goodHeader, x5u: 'https://attacker.test/cert' },
    { ...goodHeader, x5c: ['MIIB'] },
    { ...goodHeader, crit: ['exp'] },
    { ...goodHeader, alg: 'RS512' },
    { ...goodHeader, alg: 'PS256' },
    { ...goodHeader, alg: 'rs256' },
    { alg: 'RS256' },
    { alg: 'RS256', kid: 42 },
    { alg: 'RS256', kid: '' },
  ]) {
    assert.equal(await reasonOf(verifier(), sign(header, goodPayload)), 'signature')
  }
})

void test('refuses a token signed by another key, or altered after signing', async () => {
  const v = verifier()
  assert.equal(await reasonOf(v, sign(goodHeader, goodPayload, other.privateKey)), 'signature')
  const [h, , s] = sign(goodHeader, goodPayload).split('.')
  const altered = `${h}.${b64({ ...goodPayload, repository: 'octo-author/other' })}.${s}`
  assert.equal(await reasonOf(v, altered), 'signature')
  assert.equal(await reasonOf(v, `${h}.${b64(goodPayload)}.`), 'signature')
})

void test('refuses another issuer, another audience, an expired token, a future nbf', async () => {
  const v = verifier()
  const cases: [Record<string, unknown>, string][] = [
    [{ ...goodPayload, iss: 'https://token.actions.githubusercontent.com/' }, 'issuer'],
    [{ ...goodPayload, iss: undefined }, 'issuer'],
    [{ ...goodPayload, aud: 'https://other-hub.test' }, 'audience'],
    [{ ...goodPayload, aud: [] }, 'audience'],
    [{ ...goodPayload, aud: undefined }, 'audience'],
    [{ ...goodPayload, exp: nowSec - 3600 }, 'expired'],
    [{ ...goodPayload, nbf: nowSec + 3600 }, 'expired'],
    [{ ...goodPayload, iat: nowSec + 3600 }, 'expired'],
  ]
  for (const [payload, reason] of cases) {
    assert.equal(await reasonOf(v, sign(goodHeader, payload)), reason, JSON.stringify(payload))
  }
})

void test('allows 60 s of clock skew and not 61', async () => {
  const v = verifier()
  const at = (over: Record<string, number>) =>
    reasonOf(v, sign(goodHeader, { ...goodPayload, ...over }))
  assert.equal(await at({ exp: nowSec - 60 }), 'ok')
  assert.equal(await at({ exp: nowSec - 61 }), 'expired')
  assert.equal(await at({ nbf: nowSec + 60, iat: nowSec + 60 }), 'ok')
  assert.equal(await at({ nbf: nowSec + 61 }), 'expired')
  assert.equal(await at({ iat: nowSec + 61 }), 'expired')
})

void test('refuses time claims that are missing or not numbers', async () => {
  const v = verifier()
  for (const over of [
    { exp: undefined },
    { exp: String(nowSec + 300) },
    { iat: undefined },
    { nbf: 'soon' },
  ]) {
    const reason = await reasonOf(v, sign(goodHeader, { ...goodPayload, ...over }))
    assert.notEqual(reason, 'ok', JSON.stringify(over))
  }
})

void test('refetches the JWKS once on an unknown kid, then waits a minute', async () => {
  let clock = NOW_MS
  let fetches = 0
  const v = verifier({
    now: () => clock,
    fetchJwks: async () => {
      fetches += 1
      return jwks
    },
  })
  assert.equal(await reasonOf(v, sign(goodHeader, goodPayload)), 'ok')
  assert.equal(fetches, 1)
  clock += 61_000
  const later = { ...goodPayload, exp: clock / 1000 + 300, iat: clock / 1000, nbf: clock / 1000 }
  assert.equal(await reasonOf(v, sign({ ...goodHeader, kid: 'unknown-1' }, later)), 'signature')
  assert.equal(await reasonOf(v, sign({ ...goodHeader, kid: 'unknown-2' }, later)), 'signature')
  assert.equal(fetches, 2)
  assert.equal(await reasonOf(v, sign(goodHeader, later)), 'ok')
  assert.equal(fetches, 2)
  clock += 60_000
  assert.equal(await reasonOf(v, sign({ ...goodHeader, kid: 'unknown-3' }, later)), 'signature')
  assert.equal(fetches, 3)
})

void test('a rotated key is found by the refetch', async () => {
  let clock = NOW_MS
  const rotatedJwk = { ...other.publicKey.export({ format: 'jwk' }), kid: 'rotated', alg: 'RS256' }
  let current: unknown = jwks
  const v = verifier({ now: () => clock, fetchJwks: async () => current })
  assert.equal(await reasonOf(v, sign(goodHeader, goodPayload)), 'ok')
  current = { keys: [publicJwk, rotatedJwk] }
  clock += 61_000
  const later = { ...goodPayload, exp: clock / 1000 + 300 }
  assert.equal(
    await reasonOf(v, sign({ ...goodHeader, kid: 'rotated' }, later, other.privateKey)),
    'ok',
  )
})

void test('concurrent tokens share one JWKS fetch', async () => {
  let fetches = 0
  const v = verifier({
    fetchJwks: async () => {
      fetches += 1
      await new Promise((resolve) => setTimeout(resolve, 5))
      return jwks
    },
  })
  const jwt = sign(goodHeader, goodPayload)
  const results = await Promise.all([v.verify(jwt), v.verify(jwt), v.verify(jwt)])
  assert.deepEqual(
    results.map((r) => r.ok),
    [true, true, true],
  )
  assert.equal(fetches, 1)
})

void test('an unreachable JWKS with no cached key is unavailable', async () => {
  const jwt = sign(goodHeader, goodPayload)
  const failing = verifier({
    fetchJwks: async () => {
      throw new Error('network down')
    },
  })
  assert.equal(await reasonOf(failing, jwt), 'unavailable')
  for (const document of [
    null,
    'nope',
    { keys: 'x' },
    { keys: [] },
    { keys: [{ kty: 'EC', kid }] },
  ]) {
    assert.equal(await reasonOf(verifier({ fetchJwks: async () => document }), jwt), 'unavailable')
  }
})

void test('a failed refetch keeps the cached keys', async () => {
  let clock = NOW_MS
  let fail = false
  const v = verifier({
    now: () => clock,
    fetchJwks: async () => {
      if (fail) throw new Error('network down')
      return jwks
    },
  })
  assert.equal(await reasonOf(v, sign(goodHeader, goodPayload)), 'ok')
  fail = true
  clock += 61_000
  const later = { ...goodPayload, exp: clock / 1000 + 300 }
  assert.equal(await reasonOf(v, sign({ ...goodHeader, kid: 'unknown' }, later)), 'signature')
  assert.equal(await reasonOf(v, sign(goodHeader, later)), 'ok')
})

void test('ignores JWKS keys that are not RSA signing keys for RS256, or too short', async () => {
  const short = generateKeyPairSync('rsa', { modulusLength: 1024 })
  const document = {
    keys: [
      { ...publicJwk, kid: 'enc', use: 'enc' },
      { ...publicJwk, kid: 'ps', alg: 'PS256' },
      { ...short.publicKey.export({ format: 'jwk' }), kid: 'short' },
      { kty: 'RSA', kid: 'broken', n: '!!', e: 'AQAB' },
      publicJwk,
    ],
  }
  const v = verifier({ fetchJwks: async () => document })
  assert.equal(await reasonOf(v, sign({ ...goodHeader, kid: 'enc' }, goodPayload)), 'signature')
  assert.equal(await reasonOf(v, sign({ ...goodHeader, kid: 'ps' }, goodPayload)), 'signature')
  assert.equal(
    await reasonOf(v, sign({ ...goodHeader, kid: 'short' }, goodPayload, short.privateKey)),
    'signature',
  )
  assert.equal(await reasonOf(v, sign({ ...goodHeader, kid: 'broken' }, goodPayload)), 'signature')
  assert.equal(await reasonOf(v, sign(goodHeader, goodPayload)), 'ok')
})

void test('a malformed token (two parts, bad base64, non-JSON) is malformed', async () => {
  const v = verifier()
  const good = sign(goodHeader, goodPayload)
  const [h, p, s] = good.split('.')
  const malformed = [
    '',
    `${h}.${p}`,
    `${h}.${p}.${s}.extra`,
    `${h}+.${p}.${s}`,
    `${h}.${p}=.${s}`,
    `${b64('not json')}.${p}.${s}`,
    `${b64('[1,2]')}.${p}.${s}`,
    `${b64('null')}.${p}.${s}`,
    sign(goodHeader, 'not json'),
    sign(goodHeader, [1, 2]),
    `${h}.${p}.${s}${'A'.repeat(20_000)}`,
  ]
  for (const jwt of malformed) {
    assert.equal(await reasonOf(v, jwt), 'malformed', jwt.slice(0, 60))
  }
})

void test('never throws, whatever it is given', async () => {
  const v = verifier()
  for (const input of [undefined, null, 42, {}, [], '...', '.', 'a.b.c'] as unknown[]) {
    const result = await v.verify(input as string)
    assert.equal(result.ok, false)
  }
  const throwingClock = verifier({
    now: () => {
      throw new Error('clock')
    },
  })
  assert.equal((await throwingClock.verify(sign(goodHeader, goodPayload))).ok, false)
})
