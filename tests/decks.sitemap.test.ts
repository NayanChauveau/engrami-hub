import assert from 'node:assert/strict'
import { test } from 'node:test'
import robots from '../src/app/robots'
import { createSitemapRoutes } from '../src/modules/decks/adapters/http/sitemap-routes'
import {
  SITEMAP_ADDRESSES,
  sitemapService,
  type SitemapDeck,
  type SitemapSource,
} from '../src/modules/decks/application/sitemap'

// The decks' sitemap: pages of at most 50,000 addresses (a small size injected here), decks then
// tags in key order with no gap and no repeat, nothing while indexing is off. That hidden and
// pending decks are absent is the read model's: tests/decks.catalogue-index.integration.ts.

function memory(deckKeys: number[], tagSlugs: string[]) {
  const decks: SitemapDeck[] = deckKeys.map((key) => ({
    key,
    handle: `h${key}`,
    deckId: `d${key}`,
    updatedAt: new Date(Date.UTC(2026, 11, 1, 0, 0, key)),
  }))
  const slugs = [...tagSlugs].sort()
  const source: SitemapSource = {
    counts: async () => ({ decks: decks.length, tags: slugs.length }),
    decksAfter: async (after, limit) =>
      decks.filter((deck) => after === null || deck.key > after).slice(0, limit),
    tagsAfter: async (after, limit) =>
      slugs.filter((slug) => after === null || slug > after).slice(0, limit),
    deckKeyAt: async (position) => decks[position]?.key ?? null,
    tagKeyAt: async (position) => slugs[position] ?? null,
  }
  return source
}

const origin = () => new URL('https://example.test')
const context = (page: string) => ({ params: Promise.resolve({ page }) })

void test('the limit is the protocol’s 50,000 addresses, two per entry', async () => {
  assert.equal(SITEMAP_ADDRESSES, 50_000)
  assert.equal(sitemapService(memory([], [])).perPage, 25_000)
})

void test('pages hold at most the cap, decks then tags, each entry once', async () => {
  const service = sitemapService(memory([3, 5, 8, 13, 21], ['alpha', 'beta', 'gamma']), {
    addresses: 6,
  })
  assert.equal(service.perPage, 3)
  assert.equal(await service.pageCount(), 3)
  const labels = async (n: number) =>
    ((await service.page(n)) ?? []).map((entry) =>
      entry.kind === 'deck' ? `${entry.handle}/${entry.deckId}` : `tag:${entry.slug}`,
    )
  assert.deepEqual(await labels(1), ['h3/d3', 'h5/d5', 'h8/d8'])
  assert.deepEqual(await labels(2), ['h13/d13', 'h21/d21', 'tag:alpha'])
  assert.deepEqual(await labels(3), ['tag:beta', 'tag:gamma'])
  assert.equal(await service.page(4), null)
  assert.equal(await service.page(0), null)
})

void test('a page boundary inside the tags, and decks alone, tags alone', async () => {
  const tagsOnly = sitemapService(memory([], ['a-b', 'c-d', 'e-f', 'g-h']), { addresses: 4 })
  assert.equal(await tagsOnly.pageCount(), 2)
  assert.deepEqual(
    ((await tagsOnly.page(2)) ?? []).map((entry) => entry.kind === 'tag' && entry.slug),
    ['e-f', 'g-h'],
  )
  const empty = sitemapService(memory([], []), { addresses: 4 })
  assert.equal(await empty.pageCount(), 0)
  assert.equal(await empty.page(1), null)
})

function setup(options: { indexing?: boolean; fail?: boolean } = {}) {
  const service = sitemapService(memory([1, 2, 3], ['mots', 'verbes']), { addresses: 4 })
  return createSitemapRoutes({
    indexing: () => options.indexing ?? true,
    origin,
    service: async () => {
      if (options.fail) throw new Error('database down')
      return service
    },
  })
}

void test('the index lists each page by its absolute address', async () => {
  const response = await setup().index()
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type') ?? '', /^application\/xml/)
  const body = await response.text()
  assert.match(body, /<sitemapindex xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/)
  assert.deepEqual(
    [...body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]),
    [
      'https://example.test/decks-sitemap/1',
      'https://example.test/decks-sitemap/2',
      'https://example.test/decks-sitemap/3',
    ],
  )
})

void test('a page lists the deck and tag pages in both languages with their alternates', async () => {
  const routes = setup()
  const first = await (await routes.page(new Request('https://example.test'), context('1'))).text()
  assert.deepEqual(
    [...first.matchAll(/<url><loc>([^<]+)<\/loc>/g)].map((match) => match[1]),
    [
      'https://example.test/fr/d/h1/d1',
      'https://example.test/en/d/h1/d1',
      'https://example.test/fr/d/h2/d2',
      'https://example.test/en/d/h2/d2',
    ],
  )
  assert.match(first, /<lastmod>2026-12-01T00:00:01\.000Z<\/lastmod>/)
  assert.match(
    first,
    /<xhtml:link rel="alternate" hreflang="x-default" href="https:\/\/example\.test\/fr\/d\/h1\/d1"\/>/,
  )
  const last = await (await routes.page(new Request('https://example.test'), context('3'))).text()
  assert.ok(last.includes('<loc>https://example.test/fr/decks/tag/verbes</loc>'), last)
  assert.ok(last.includes('<loc>https://example.test/en/decks/tag/verbes</loc>'))
  assert.ok(!last.includes('<lastmod>'), 'a tag page has no modification date')
})

void test('while indexing is off: an empty index, no page; a bad page is a 404; a failure a bare 500', async () => {
  const off = setup({ indexing: false })
  const empty = await (await off.index()).text()
  assert.ok(!empty.includes('<sitemap>'), empty)
  assert.equal((await off.page(new Request('https://example.test'), context('1'))).status, 404)
  const on = setup()
  for (const page of ['0', '4', '01', '-1', '1.5', 'abc', '99999999'])
    assert.equal(
      (await on.page(new Request('https://example.test'), context(page))).status,
      404,
      page,
    )
  const broken = setup({ fail: true })
  assert.equal((await broken.index()).status, 500)
  assert.equal((await broken.page(new Request('https://example.test'), context('1'))).status, 500)
})

void test('robots.txt lists the kit’s sitemap and the decks’', () => {
  const before = { ...process.env }
  process.env['PUBLIC_INDEXING'] = 'true'
  process.env['APP_URL'] = 'https://example.test'
  try {
    assert.deepEqual(robots().sitemap, [
      'https://example.test/sitemap.xml',
      'https://example.test/decks-sitemap.xml',
    ])
    const rules = robots().rules
    const disallow = Array.isArray(rules) ? [] : [rules.disallow ?? []].flat()
    assert.ok(disallow.includes('/d/') && disallow.includes('/preview/'), 'the disallow list stays')
  } finally {
    process.env = before
  }
})
