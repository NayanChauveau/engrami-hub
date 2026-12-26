import assert from 'node:assert/strict'
import { test } from 'node:test'
import robots from '../src/app/robots'
import { createSitemapRoutes } from '../src/modules/decks/adapters/http/sitemap-routes'
import {
  entriesPerPage,
  SITEMAP_ADDRESSES,
  sitemapService,
  type SitemapDeck,
  type SitemapPlan,
  type SitemapSource,
} from '../src/modules/decks/application/sitemap'

// The decks' sitemap: pages of at most 50,000 addresses (a small size injected here), decks then
// tags in key order with no gap and no repeat, nothing while indexing is off. That hidden and
// pending decks are absent is the read model's: tests/decks.catalogue-index.integration.ts.

/** The plan `refreshCounters` stores: the key closing each page, decks first, then tags. */
function planOf(deckKeys: number[], tagSlugs: string[], perPage: number): SitemapPlan {
  const keys: (number | string)[] = [...deckKeys, ...[...tagSlugs].sort()]
  const ends = keys.filter((_, at) => (at + 1) % perPage === 0)
  return { perPage, decks: deckKeys.length, tags: tagSlugs.length, ends }
}

/** A source over lists; `reads` counts the statements, `plan` null is « no refresh yet ». */
function memory(deckKeys: number[], tagSlugs: string[], plan: SitemapPlan | null) {
  const decks: SitemapDeck[] = deckKeys.map((key) => ({
    key,
    handle: `h${key}`,
    deckId: `d${key}`,
    updatedAt: new Date(Date.UTC(2026, 11, 1, 0, 0, key)),
  }))
  const slugs = [...tagSlugs].sort()
  const reads: string[] = []
  const source: SitemapSource = {
    plan: async () => {
      reads.push('plan')
      return plan
    },
    decksAfter: async (after, limit, upTo) => {
      reads.push(`decks>${after}<=${upTo}`)
      return decks
        .filter(
          (deck) =>
            (after === null || deck.key > after) && (upTo === undefined || deck.key <= upTo),
        )
        .slice(0, limit)
    },
    tagsAfter: async (after, limit, upTo) => {
      reads.push(`tags>${after}<=${upTo}`)
      return slugs
        .filter((slug) => (after === null || slug > after) && (upTo === undefined || slug <= upTo))
        .slice(0, limit)
    },
  }
  return { source, reads }
}

const origin = () => new URL('https://example.test')
const context = (page: string) => ({ params: Promise.resolve({ page }) })

void test('the limit is the protocol’s 50,000 addresses, two per entry', () => {
  assert.equal(SITEMAP_ADDRESSES, 50_000)
  assert.equal(entriesPerPage(), 25_000)
  assert.equal(entriesPerPage(6), 3)
})

void test('pages are one range read from the stored boundaries, decks then tags', async () => {
  const decks = [3, 5, 8, 13, 21]
  const tags = ['alpha', 'beta', 'gamma']
  const { source, reads } = memory(decks, tags, planOf(decks, tags, 3))
  const service = sitemapService(source)
  assert.equal(await service.pageCount(), 3)
  const labels = async (n: number) =>
    ((await service.page(n)) ?? []).map((entry) =>
      entry.kind === 'deck' ? `${entry.handle}/${entry.deckId}` : `tag:${entry.slug}`,
    )
  reads.length = 0
  assert.deepEqual(await labels(1), ['h3/d3', 'h5/d5', 'h8/d8'])
  assert.deepEqual(reads, ['plan', 'decks>null<=8'], 'the first page: the plan, one range')
  reads.length = 0
  assert.deepEqual(await labels(2), ['h13/d13', 'h21/d21', 'tag:alpha'])
  assert.deepEqual(
    reads,
    ['plan', 'decks>8<=undefined', 'tags>null<=alpha'],
    'starts after the stored key',
  )
  reads.length = 0
  assert.deepEqual(await labels(3), ['tag:beta', 'tag:gamma'])
  assert.deepEqual(reads, ['plan', 'tags>alpha<=undefined'])
  assert.equal(await service.page(4), null)
  assert.equal(await service.page(0), null)
})

void test('a page boundary inside the tags, tags alone, nothing at all', async () => {
  const tags = ['a-b', 'c-d', 'e-f', 'g-h']
  const tagsOnly = sitemapService(memory([], tags, planOf([], tags, 2)).source)
  assert.equal(await tagsOnly.pageCount(), 2)
  assert.deepEqual(
    ((await tagsOnly.page(2)) ?? []).map((entry) => entry.kind === 'tag' && entry.slug),
    ['e-f', 'g-h'],
  )
  const empty = sitemapService(memory([], [], planOf([], [], 2)).source)
  assert.equal(await empty.pageCount(), 0)
  assert.equal(await empty.page(1), null)
})

/** Every page of a service over the live lists, as labels. */
async function everyPage(service: ReturnType<typeof sitemapService>) {
  const pages: string[][] = []
  for (let n = 1; n <= (await service.pageCount()); n++)
    pages.push(
      ((await service.page(n)) ?? []).map((entry) =>
        entry.kind === 'deck' ? `d${entry.key}` : `t${entry.slug}`,
      ),
    )
  return pages
}

void test('a stale plan: a removed deck or tag does not make a page run into the next one', async () => {
  const planned = [1, 2, 3, 4, 5, 6, 7, 8, 9]
  const plan = planOf(planned, ['a', 'c', 'e', 'g', 'i', 'k'], 3)
  // Deck 5 and tag c are gone since the refresh.
  const live = memory(
    planned.filter((key) => key !== 5),
    ['a', 'e', 'g', 'i', 'k'],
    plan,
  )
  const pages = await everyPage(sitemapService(live.source))
  assert.deepEqual(pages, [
    ['d1', 'd2', 'd3'],
    ['d4', 'd6'],
    ['d7', 'd8', 'd9'],
    ['ta', 'te'],
    ['tg', 'ti', 'tk'],
  ])
})

void test('a stale plan: tags added mid-range never push a page over the cap or into the next', async () => {
  const plan = planOf([], ['a', 'c', 'e', 'g', 'i', 'k'], 3)
  const live = memory([], ['a', 'b', 'c', 'd', 'e', 'g', 'i', 'j', 'k'], plan)
  const pages = await everyPage(sitemapService(live.source))
  assert.ok(
    pages.every((page) => page.length <= 3),
    JSON.stringify(pages),
  )
  const all = pages.flat()
  assert.equal(new Set(all).size, all.length, 'no entry twice')
  assert.deepEqual(pages[1], ['tg', 'ti', 'tj'], 'the second range, capped')
})

void test('before the first refresh: one page of the first decks, no count, no offset', async () => {
  const keys = Array.from({ length: 30_000 }, (_, at) => at + 1)
  const { source, reads } = memory(keys, ['alpha'], null)
  const service = sitemapService(source)
  assert.equal(await service.pageCount(), 1)
  const first = await service.page(1)
  assert.equal(first?.length, 25_000)
  assert.deepEqual(reads, ['plan', 'plan', 'decks>null<=undefined'])
  assert.equal(await service.page(2), null)
})

function setup(options: { indexing?: boolean; fail?: boolean; logged?: unknown[] } = {}) {
  const service = sitemapService(
    memory([1, 2, 3], ['mots', 'verbes'], planOf([1, 2, 3], ['mots', 'verbes'], 2)).source,
  )
  return createSitemapRoutes({
    indexing: () => options.indexing ?? true,
    origin,
    onError: (error) => options.logged?.push(error),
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
  // Our 404 says why (the http test tells it from a missing route, which answers Next's own).
  const gone = await off.page(new Request('https://example.test'), context('1'))
  assert.equal(gone.headers.get('x-decks-sitemap'), 'indexing-off')
  const past = await on.page(new Request('https://example.test'), context('4'))
  assert.equal(past.headers.get('x-decks-sitemap'), 'no-such-page')
  const logged: unknown[] = []
  const broken = setup({ fail: true, logged })
  assert.equal((await broken.index()).status, 500)
  assert.equal((await broken.page(new Request('https://example.test'), context('1'))).status, 500)
  assert.equal(logged.length, 2, 'each failure is reported, with its cause')
  assert.ok(logged.every((error) => error instanceof Error && error.message === 'database down'))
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
