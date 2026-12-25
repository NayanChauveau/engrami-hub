// Point 8 of the sites going up to prochaine: robots.txt from the modules and the site, and the
// words a site's values share with generic code.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import robots from '../src/app/robots'
import { modules } from '../src/modules'
import { siteValues } from '../scripts/site-values.mjs'
import { parseSite } from '../src/core/site'
import { sitemapURLs } from '../src/core/http/seo'

void test('robots.txt: the order pages are private only with the orders module', () => {
  const before = { ...process.env }
  process.env['PUBLIC_INDEXING'] = 'true'
  process.env['APP_URL'] = 'https://example.test'
  try {
    const rules = robots().rules
    const disallow = Array.isArray(rules) ? [] : [rules.disallow ?? []].flat()
    assert.ok(disallow.includes('/admin') && disallow.includes('/api/'))
    const withOrders = modules.some((entry) => entry.name === 'orders')
    assert.equal(disallow.includes('/fr/commande/suivi'), withOrders)
  } finally {
    process.env = before
  }
})

void test('robots.disallow takes paths, refuses anything else', () => {
  const raw = JSON.parse(readFileSync('site.config.json', 'utf8')) as Record<string, unknown>
  assert.deepEqual(parseSite({ ...raw, robots: { disallow: ['/d/', '/preview/'] } }).robots, {
    disallow: ['/d/', '/preview/'],
  })
  assert.throws(() => parseSite({ ...raw, robots: { disallow: ['d/'] } }))
  assert.throws(() => parseSite({ ...raw, robots: { disallow: ['/d/*?x'] } }))
})

void test('robots.sitemaps: the site’s sitemaps after the kit’s, plain paths only', () => {
  const raw = JSON.parse(readFileSync('site.config.json', 'utf8')) as Record<string, unknown>
  const sitemaps = ['/decks-sitemap.xml', '/fr/plan']
  assert.deepEqual(parseSite({ ...raw, robots: { sitemaps } }).robots, { sitemaps })
  for (const wrong of [
    ['decks-sitemap.xml'],
    ['https://example.test/plan.xml'],
    ['/../plan.xml'],
    ['//example.test/plan.xml'],
    ['/plan.xml?x=1'],
    ['/plan/'],
    ['/sitemap.xml'],
    ['/plan.xml', '/plan.xml'],
  ])
    assert.throws(() => parseSite({ ...raw, robots: { sitemaps: wrong } }), String(wrong))
  const before = { ...process.env }
  process.env['APP_URL'] = 'https://example.test'
  try {
    assert.deepEqual(sitemapURLs(), ['https://example.test/sitemap.xml'])
    assert.deepEqual(sitemapURLs(sitemaps), [
      'https://example.test/sitemap.xml',
      'https://example.test/decks-sitemap.xml',
      'https://example.test/fr/plan',
    ])
  } finally {
    process.env = before
  }
})

void test('a value the site shares with generic code is left out of the check, any case', () => {
  const config = {
    slug: 'deck-hub',
    identity: { displayName: 'Deck Hub', domain: 'deckhub.example.test' },
    app: { port: 3210 },
    deploy: { directory: '/srv/deck-hub', defaultHost: 'deckhub.example.test' },
  }
  assert.ok(siteValues(config).includes('deck'))
  const shared = siteValues({ ...config, siteValues: { shared: ['Deck'] } })
  assert.ok(!shared.includes('deck'))
  assert.ok(shared.includes('deck-hub') && shared.includes('Deck Hub'))
})
