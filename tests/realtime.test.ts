import assert from 'node:assert/strict'
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import { test } from 'node:test'
import { personalChannel } from '../src/core/realtime/channel'
import { realtimeConfig, type RealtimeConfig } from '../src/core/realtime/config'
import { centrifugoPublisher, RealtimeUnavailable } from '../src/core/realtime/publisher'
import { connectionToken, TOKEN_SECONDS, tokenResponse } from '../src/core/realtime/token'

const pair = () => generateKeyPairSync('ec', { namedCurve: 'P-256' })
const { privateKey, publicKey } = pair()
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const env = {
  REALTIME_PUBLIC_URL: 'wss://site.example.test/connection/websocket',
  REALTIME_API_URL: 'http://realtime:9000/',
  REALTIME_API_KEY: 'k'.repeat(40),
  REALTIME_TOKEN_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
}
const loaded = realtimeConfig(env)
if (!loaded) throw new Error('configuration attendue')
const config: RealtimeConfig = loaded
const NOW = new Date('2026-12-16T12:00:00Z')

function decode(token: string) {
  const [head = '', body = '', signature = ''] = token.split('.')
  return {
    head: JSON.parse(Buffer.from(head, 'base64url').toString()) as Record<string, unknown>,
    body: JSON.parse(Buffer.from(body, 'base64url').toString()) as Record<string, unknown>,
    valid: (key = publicKey) =>
      verify(
        'sha256',
        Buffer.from(`${head}.${body}`),
        { key, dsaEncoding: 'ieee-p1363' },
        Buffer.from(signature, 'base64url'),
      ),
  }
}

void test('realtime: without every setting, no server (null), and nothing invented', () => {
  for (const key of Object.keys(env)) assert.equal(realtimeConfig({ ...env, [key]: '' }), null, key)
  assert.equal(realtimeConfig({}), null)
  assert.equal(config.apiUrl, 'http://realtime:9000')
  assert.equal(
    realtimeConfig({ ...env, REALTIME_TOKEN_PRIVATE_KEY: pem })?.publicUrl,
    env.REALTIME_PUBLIC_URL,
  )
})

void test('realtime: a key that is not P-256, or an address of the wrong kind, is refused', () => {
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    type: 'pkcs8',
    format: 'pem',
  })
  assert.throws(
    () => realtimeConfig({ ...env, REALTIME_TOKEN_PRIVATE_KEY: rsa.toString() }),
    /P-256/,
  )
  assert.throws(() => realtimeConfig({ ...env, REALTIME_PUBLIC_URL: 'https://x.test' }), /ws/)
  assert.throws(() => realtimeConfig({ ...env, REALTIME_API_URL: 'realtime:9000' }), /http/)
})

void test('realtime: the connection token is ES256, for one account, 10 minutes, and names no channel', () => {
  const { token, expiresAt } = connectionToken(config, 'compte-1', NOW)
  const { head, body, valid } = decode(token)
  assert.deepEqual(head, { alg: 'ES256', typ: 'JWT' })
  assert.deepEqual(body, { sub: 'compte-1', exp: NOW.getTime() / 1000 + TOKEN_SECONDS })
  assert.equal(expiresAt.getTime(), NOW.getTime() + 600_000)
  assert.ok(valid())
  assert.ok(!valid(createPublicKey(pair().privateKey)), 'another key does not verify it')
})

void test('realtime: an identifier that could name another channel gets no token', () => {
  for (const id of ['', 'a:b', 'a#b', 'a b', 'x'.repeat(129)])
    assert.throws(() => connectionToken(config, id, NOW), /invalide/, id)
  assert.equal(personalChannel('compte-1'), 'personal:#compte-1')
})

void test('realtime: the token answer is never cached, says realtime_off without a server', async () => {
  const off = tokenResponse(null, 'compte-1', NOW)
  assert.equal(off.status, 404)
  assert.deepEqual(await off.json(), { error: 'realtime_off' })
  assert.equal(off.headers.get('cache-control'), 'no-store')
  const on = tokenResponse(config, 'compte-1', NOW)
  assert.equal(on.status, 200)
  assert.equal(on.headers.get('cache-control'), 'no-store')
  assert.equal(on.headers.get('access-control-allow-origin'), null)
  const body = (await on.json()) as { url: string; token: string; expiresAt: string }
  assert.equal(body.url, env.REALTIME_PUBLIC_URL)
  assert.equal(decode(body.token).body['sub'], 'compte-1')
  assert.equal(body.expiresAt, '2026-12-16T12:10:00.000Z')
})

void test('realtime: a publication goes to the personal channel, with the API key and the idempotency key', async () => {
  const calls: { url: string; headers: Headers; body: unknown }[] = []
  const publisher = centrifugoPublisher(config, (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: new Headers(init.headers), body: JSON.parse(init.body as string) })
    return Response.json({ result: {} })
  }) as typeof fetch)
  await publisher.publish('compte-1', { thread: '7', message: '42' }, 'evenement-3')
  await publisher.disconnect('compte-1')
  const [publish, disconnect] = calls
  assert.ok(publish && disconnect)
  assert.equal(publish.url, 'http://realtime:9000/api/publish')
  assert.equal(publish.headers.get('x-api-key'), 'k'.repeat(40))
  assert.deepEqual(publish.body, {
    channel: 'personal:#compte-1',
    data: { thread: '7', message: '42' },
    idempotency_key: 'evenement-3',
  })
  assert.equal(disconnect.url, 'http://realtime:9000/api/disconnect')
  assert.deepEqual(disconnect.body, { user: 'compte-1' })
})

void test('realtime: a server down, refusing or answering an error is RealtimeUnavailable, never the key', async () => {
  const answers: (() => Promise<Response>)[] = [
    () => Promise.reject(new TypeError('fetch failed')),
    () => Promise.resolve(new Response('', { status: 401 })),
    () => Promise.resolve(Response.json({ error: { code: 102, message: 'unknown channel' } })),
  ]
  for (const answer of answers) {
    const publisher = centrifugoPublisher(config, () => answer())
    await assert.rejects(publisher.publish('compte-1', {}, 'e'), (error: unknown) => {
      assert.ok(error instanceof RealtimeUnavailable)
      assert.ok(!error.message.includes('k'.repeat(40)))
      return true
    })
  }
})
