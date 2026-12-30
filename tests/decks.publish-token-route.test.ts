import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  handlePublishToken,
  MAX_PUBLISH_TOKEN_BODY_BYTES,
  type Exchange,
} from '../src/modules/decks/adapters/http/publish-token-handler'

// POST /api/publish-token: the route's own work (media type, bounded body, JSON, passing the
// use case's answer through). The real route runs on the production build in tests/decks.http.ts.

function setup(exchange?: Exchange) {
  const calls: unknown[] = []
  const wrapped: Exchange = async (input) => {
    calls.push(input)
    return exchange
      ? exchange(input)
      : { httpStatus: 200, body: { token: 'ens_x', deck: 'demo-deck' } }
  }
  const post = (body: BodyInit | null, type: string | null = 'application/json') =>
    handlePublishToken(
      new Request('https://hub.test/api/publish-token', {
        method: 'POST',
        headers: type === null ? {} : { 'Content-Type': type },
        body,
        duplex: 'half',
      } as RequestInit),
      wrapped,
    )
  return { post, calls }
}

void test('answers 413 past 16 KiB without parsing', async () => {
  const s = setup()
  // Valid JSON that would parse, just too long; and a stream whose Content-Length is absent.
  const padded = JSON.stringify({
    oidc: 'a'.repeat(MAX_PUBLISH_TOKEN_BODY_BYTES),
    deck: 'demo-deck',
  })
  const sized = await s.post(padded)
  assert.equal(sized.status, 413)
  const streamed = await s.post(
    new ReadableStream<Uint8Array>({
      start(controller) {
        const chunk = new TextEncoder().encode('{"oidc":"')
        controller.enqueue(chunk)
        for (let i = 0; i < 20; i++) controller.enqueue(new Uint8Array(1024).fill(97))
        controller.close()
      },
    }),
  )
  assert.equal(streamed.status, 413)
  assert.equal(s.calls.length, 0)
  const body = (await streamed.json()) as { status: string; errors: { where: string }[] }
  assert.equal(body.status, 'rejected')
  assert.equal(streamed.headers.get('cache-control'), 'private, no-store')
})

void test('answers 415 for text/plain', async () => {
  const s = setup()
  const response = await s.post('{"oidc":"a","deck":"demo-deck"}', 'text/plain')
  assert.equal(response.status, 415)
  assert.equal((await s.post('{}', null)).status, 415)
  assert.equal(s.calls.length, 0)
})

void test('answers 400 for invalid JSON', async () => {
  const s = setup()
  const response = await s.post('{"oidc": ')
  assert.equal(response.status, 400)
  assert.equal(((await response.json()) as { status: string }).status, 'rejected')
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(s.calls.length, 0)
})

void test("passes oidc and deck through and returns the use case's status and body", async () => {
  const s = setup(async () => ({
    httpStatus: 429,
    body: { status: 'rejected', errors: [{ where: 'rate', message: 'Retry in 7 s.' }] },
    retryAfter: 7,
  }))
  const response = await s.post(
    JSON.stringify({ oidc: 'header.payload.signature', deck: 'octo-author/demo-deck' }),
    'application/json; charset=utf-8',
  )
  assert.deepEqual(s.calls, [{ oidc: 'header.payload.signature', deck: 'octo-author/demo-deck' }])
  assert.equal(response.status, 429)
  assert.equal(response.headers.get('retry-after'), '7')
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.deepEqual(await response.json(), {
    status: 'rejected',
    errors: [{ where: 'rate', message: 'Retry in 7 s.' }],
  })

  const ok = setup()
  const granted = await ok.post(JSON.stringify({ oidc: 'a.b.c', deck: 'demo-deck' }))
  assert.equal(granted.status, 200)
  assert.equal(granted.headers.get('retry-after'), null)

  // Not an object: the use case's own request error, without calling it.
  const bare = await ok.post('"text"')
  assert.equal(bare.status, 400)
  assert.equal(ok.calls.length, 1)
})

void test('a thrown error is a 500 with the server message and no stack', async () => {
  const s = setup(async () => {
    throw new Error('connect ECONNREFUSED 10.0.0.1:5432 at /srv/app/store.ts:12:3')
  })
  const response = await s.post(JSON.stringify({ oidc: 'secret.jwt.value', deck: 'demo-deck' }))
  assert.equal(response.status, 500)
  const text = await response.text()
  assert.ok(!text.includes('ECONNREFUSED'))
  assert.ok(!text.includes('secret.jwt.value'))
  assert.ok(!/\bat .+:\d+/.test(text))
  const body = JSON.parse(text) as { status: string; errors: { where: string }[] }
  assert.equal(body.status, 'rejected')
  assert.equal(body.errors[0]?.where, 'server')
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
})
