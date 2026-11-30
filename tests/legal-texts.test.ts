import assert from 'node:assert/strict'
import { test } from 'node:test'
import { legalLabels, legalPageKeys, legalSlugs } from '../src/core/i18n/legal'
import {
  engramiLegalTexts,
  legalRichText,
  plainText,
  replacePlaceholderLegalPages,
} from '../src/site/legal-texts'
import { legalPlaceholders } from '../src/site/legal-placeholders'

void test('legal: terms of use, not terms of sale', () => {
  assert.equal(legalSlugs.fr.terms, 'conditions-d-utilisation')
  assert.equal(legalSlugs.en.terms, 'terms-of-use')
  assert.equal(legalLabels.fr.terms, 'Conditions d’utilisation')
  assert.equal(legalLabels.en.terms, 'Terms of use')
})

void test('legal: no bracketed placeholder ([…]) in the Engrami texts, and the facts the owner gave', () => {
  for (const locale of ['fr', 'en'] as const) {
    const all = legalPageKeys.map((key) =>
      plainText(legalRichText(engramiLegalTexts[locale][key].body)),
    )
    for (const text of all) assert.doesNotMatch(text, /\[[^\]]*\]/, text.slice(0, 80))
    const notice = all[0] ?? ''
    assert.match(notice, /Nayan Chauveau/)
    assert.match(notice, /bonjour@engrami\.app/)
    assert.match(notice, /Hostinger International Ltd/)
    assert.match(notice, /61 Lordou Vironos Street/)
    assert.match(all[2] ?? '', /bonjour@engrami\.app/)
    for (const key of legalPageKeys)
      assert.equal(engramiLegalTexts[locale][key].title.length > 3, true, `${locale} ${key}`)
  }
  assert.equal(engramiLegalTexts.fr.terms.title, 'Conditions d’utilisation')
})

void test('legal: plainText reads back what legalRichText wrote, headings included', () => {
  const body = ['Un', { h: 'Titre' }, 'Deux']
  assert.equal(plainText(legalRichText(body)), 'Un\nTitre\nDeux')
  // The placeholders as the seed wrote them read back as their paragraphs.
  assert.equal(
    plainText(legalRichText(legalPlaceholders.fr.terms.body)),
    legalPlaceholders.fr.terms.body.join('\n'),
  )
})

void test('legal: a page never written (as in production) gets the texts; an edited one is kept', async () => {
  const pages: Record<string, Record<string, unknown>> = {
    fr: {
      legalNotice: { title: null, body: null },
      terms: { title: null, body: null, version: 'brouillon' },
      privacy: { title: 'Ma page', body: legalRichText(['Écrite à la main.']) },
    },
    en: {
      legalNotice: { title: null, body: null },
      terms: { title: null, body: null },
      privacy: { title: null, body: null },
    },
  }
  const updates: { locale: string; keys: string[]; version?: unknown }[] = []
  const payload = {
    findGlobal: async ({ locale }: { locale: 'fr' | 'en' }) => pages[locale],
    updateGlobal: async ({ locale, data }: { locale: string; data: Record<string, unknown> }) => {
      const terms = data['terms'] as { version?: unknown } | undefined
      updates.push({
        locale,
        keys: Object.keys(data),
        ...(terms ? { version: terms.version } : {}),
      })
      return data
    },
  } as unknown as Parameters<typeof replacePlaceholderLegalPages>[0]
  assert.deepEqual(await replacePlaceholderLegalPages(payload), [
    'fr:legalNotice',
    'fr:terms',
    'en:legalNotice',
    'en:terms',
    'en:privacy',
  ])
  assert.deepEqual(updates, [
    // A page never written gets the texts' version, never the default « brouillon ».
    { locale: 'fr', keys: ['legalNotice', 'terms'], version: '2026-11-30' },
    { locale: 'en', keys: ['legalNotice', 'terms', 'privacy'], version: '2026-11-30' },
  ])
})
