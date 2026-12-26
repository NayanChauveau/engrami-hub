import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTagsRoutes, TAG_SEARCH_RATE } from '../src/modules/decks/adapters/http/tags-routes'

// GET /api/tags/suggest?q=: the tag field's suggestions, public, short-cached, limited per address. The
// real route runs against PostgreSQL in tests/decks.catalogue.http.ts.

function setup(options: { blocked?: boolean; fail?: boolean } = {}) {
  let now = 0
  const asked: [string, number][] = []
  const routes = createTagsRoutes({
    clock: () => now,
    blocked: async () => options.blocked ?? false,
    suggest: async (prefix, limit) => {
      asked.push([prefix, limit])
      if (options.fail) throw new Error('database down')
      return [
        { slug: 'anatomie', label: 'Anatomie' },
        { slug: 'anatomie-comparee', label: 'Anatomie comparée' },
      ]
    },
  })
  const get = (query: string, ip = '203.0.113.1') =>
    routes.searchTags(
      new Request(`https://hub.test/api/tags/suggest${query}`, { headers: { 'x-real-ip': ip } }),
    )
  return { get, asked, tick: (ms: number) => void (now += ms) }
}

void test('the tags starting like what is typed, at most 10, cached a minute by anyone', async () => {
  const s = setup()
  const response = await s.get('?q=Ana')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'public, max-age=60')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.match(response.headers.get('content-type') ?? '', /^application\/json/)
  assert.deepEqual(await response.json(), {
    tags: [
      { slug: 'anatomie', label: 'Anatomie' },
      { slug: 'anatomie-comparee', label: 'Anatomie comparée' },
    ],
  })
  assert.deepEqual(s.asked, [['Ana', 10]])
})

void test('nothing typed, or more than a tag can hold: no tag, and no query', async () => {
  const s = setup()
  for (const query of ['', '?q=', '?q=%20%20', `?q=${'a'.repeat(41)}`]) {
    const response = await s.get(query)
    assert.equal(response.status, 200, query)
    assert.deepEqual(await response.json(), { tags: [] }, query)
  }
  assert.deepEqual(s.asked, [])
})

void test('past the limit per address: 429 with Retry-After, the others still answered', async () => {
  const s = setup()
  for (let n = 0; n < TAG_SEARCH_RATE.limit; n++) assert.equal((await s.get('?q=an')).status, 200)
  const refused = await s.get('?q=an')
  assert.equal(refused.status, 429)
  assert.ok(Number(refused.headers.get('retry-after')) >= 1)
  assert.equal(refused.headers.get('cache-control'), 'no-store')
  assert.equal((await s.get('?q=an', '198.51.100.7')).status, 200)
  s.tick(TAG_SEARCH_RATE.windowMs)
  assert.equal((await s.get('?q=an')).status, 200)
})

void test('during maintenance nothing is read; a failure is a 500 that says nothing', async () => {
  const closed = setup({ blocked: true })
  const response = await closed.get('?q=an')
  assert.equal(response.status, 503)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(closed.asked, [])
  const broken = setup({ fail: true })
  const failed = await broken.get('?q=an')
  assert.equal(failed.status, 500)
  assert.deepEqual(await failed.json(), { error: 'server_error' })
})
