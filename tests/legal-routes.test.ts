import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { TERMS_SLUGS, legalPageKeys, legalSlugs, termsLabels } from '../src/core/i18n/legal'
import { parseSite } from '../src/core/site'

const folder = 'src/app/(frontend)/[locale]/(legal)'

void test('each legal slug has its route, serving its page; nothing else is a legal route', () => {
  const expected = new Map<string, string>()
  for (const locale of ['fr', 'en'] as const)
    for (const key of legalPageKeys) expected.set(legalSlugs[locale][key], key)
  // Point 6: both kinds of terms have their route; the one the site does not use redirects.
  for (const kind of ['sale', 'use'] as const)
    for (const locale of ['fr', 'en'] as const) expected.set(TERMS_SLUGS[kind][locale], 'terms')
  const routes = readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
  assert.deepEqual(routes.sort(), [...expected.keys()].sort())
  for (const [slug, key] of expected) {
    const page = readFileSync(`${folder}/${slug}/page.tsx`, 'utf8')
    assert.ok(page.includes(`legalPage('${key}', '${slug}')`), slug)
    // Read statically by Next.js: a re-export would not count.
    assert.ok(page.includes("export const dynamic = 'force-dynamic'"), slug)
  }
})

void test('point 6: terms of sale by default, terms of use for a site that sells nothing', () => {
  assert.deepEqual(TERMS_SLUGS.sale, { fr: 'conditions-generales-de-vente', en: 'terms-of-sale' })
  assert.deepEqual(TERMS_SLUGS.use, {
    fr: 'conditions-generales-d-utilisation',
    en: 'terms-of-use',
  })
  assert.equal(termsLabels.use.fr, 'Conditions générales d’utilisation')
  assert.equal(termsLabels.use.en, 'Terms of use')
  const raw = JSON.parse(readFileSync('site.config.json', 'utf8')) as Record<string, unknown>
  assert.equal(parseSite({ ...raw, legal: { terms: 'use' } }).legal?.terms, 'use')
  assert.throws(() => parseSite({ ...raw, legal: { terms: 'rent' } }))
})
