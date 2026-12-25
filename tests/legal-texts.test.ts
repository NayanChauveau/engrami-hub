import assert from 'node:assert/strict'
import { test } from 'node:test'
import { legalLabels, legalPageKeys, legalSlugs } from '../src/core/i18n/legal'
import {
  engramiLegalTexts,
  legalRichText,
  plainText,
  previousLegalTexts,
  replacePlaceholderLegalPages,
  reviewsLegalTexts,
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
    { locale: 'fr', keys: ['legalNotice', 'terms'], version: '2026-12-24' },
    { locale: 'en', keys: ['legalNotice', 'terms', 'privacy'], version: '2026-12-24' },
  ])
})

void test('legal: a page still holding the 2026-11-30 texts gets the reviews additions and the new terms version; an edited one is kept', async () => {
  const held = (l: 'fr' | 'en', k: 'legalNotice' | 'terms' | 'privacy') => ({
    title: previousLegalTexts[l][k].title,
    body: legalRichText(previousLegalTexts[l][k].body),
    ...(k === 'terms' ? { version: '2026-11-30' } : {}),
  })
  const pages: Record<string, Record<string, unknown>> = {
    fr: {
      legalNotice: held('fr', 'legalNotice'),
      terms: held('fr', 'terms'),
      privacy: held('fr', 'privacy'),
    },
    en: {
      legalNotice: held('en', 'legalNotice'),
      terms: held('en', 'terms'),
      privacy: held('en', 'privacy'),
    },
  }
  const written: Record<string, Record<string, { version?: unknown }>> = {}
  const payload = {
    findGlobal: async ({ locale }: { locale: 'fr' | 'en' }) => pages[locale],
    updateGlobal: async ({
      locale,
      data,
    }: {
      locale: string
      data: Record<string, { version?: unknown }>
    }) => {
      written[locale] = data
      return data
    },
  } as unknown as Parameters<typeof replacePlaceholderLegalPages>[0]
  assert.deepEqual(await replacePlaceholderLegalPages(payload), [
    'fr:terms',
    'fr:privacy',
    'en:terms',
    'en:privacy',
  ])
  assert.equal(written['fr']?.['terms']?.version, '2026-12-24')
  assert.equal(written['en']?.['terms']?.version, '2026-12-24')

  type Written = { title?: string; body?: unknown } | undefined
  const wrote = (locale: string, key: string): Written =>
    (written[locale] as Record<string, Written> | undefined)?.[key]
  // An upgraded page holds the new heading.
  assert.match(plainText(wrote('fr', 'terms')?.body), /Avis sur les decks/)
  // One run takes the 2026-11-30 texts straight to the current ones.
  assert.match(plainText(wrote('fr', 'privacy')?.body), /Statistiques des decks/)

  // A page whose body is the previous text but whose title was edited: body upgraded, title kept.
  const retitled: Record<string, unknown> = {
    legalNotice: held('fr', 'legalNotice'),
    terms: { ...held('fr', 'terms'), title: 'Mes conditions' },
    privacy: held('fr', 'privacy'),
  }
  pages['fr'] = retitled
  await replacePlaceholderLegalPages(payload)
  assert.equal(wrote('fr', 'terms')?.title, 'Mes conditions')
  assert.match(plainText(wrote('fr', 'terms')?.body), /Avis sur les decks/)
  assert.equal(wrote('fr', 'privacy')?.title, engramiLegalTexts.fr.privacy.title)

  // A hand-edited terms page keeps its old version.
  const handEdited = JSON.stringify(held('fr', 'terms').body).replace('Objet', 'Objets')
  pages['fr'] = {
    legalNotice: held('fr', 'legalNotice'),
    terms: { title: 'T', body: JSON.parse(handEdited) as unknown, version: '2026-11-30' },
    privacy: held('fr', 'privacy'),
  }
  delete written['fr']
  await replacePlaceholderLegalPages(payload)
  assert.equal(wrote('fr', 'terms'), undefined)

  // The legal notice is unchanged by the reviews: left as it is. One word changed by hand: the page is left alone.
  const edited = JSON.stringify(pages['fr']['terms']).replace('Objet', 'Objets')
  pages['fr'] = { ...pages['fr'], terms: JSON.parse(edited) as unknown }
  const again = await replacePlaceholderLegalPages(payload)
  assert.equal(again.includes('fr:terms'), false)
  assert.equal(again.includes('fr:privacy'), true)
})

void test('legal: the reviews additions are in both languages', () => {
  const read = (l: 'fr' | 'en', k: 'terms' | 'privacy') =>
    plainText(legalRichText(engramiLegalTexts[l][k].body))
  assert.match(read('fr', 'terms'), /Avis sur les decks/)
  assert.match(read('fr', 'terms'), /Signaler une erreur/)
  assert.match(read('fr', 'privacy'), /compte supprimé/)
  assert.match(read('fr', 'privacy'), /bonjour@engrami\.app/)
  assert.match(read('en', 'terms'), /Reviews of decks/)
  assert.match(read('en', 'privacy'), /account deleted/)
})

void test('legal: the privacy page says what deck statistics count and that followers are public', () => {
  const read = (l: 'fr' | 'en') => plainText(legalRichText(engramiLegalTexts[l].privacy.body))
  assert.match(read('fr'), /Statistiques des decks : Engrami compte, par jour/)
  assert.match(read('fr'), /ni adresse IP/)
  assert.match(read('fr'), /est public/)
  assert.match(read('fr'), /compte supprimé/)
  assert.match(read('en'), /Deck statistics: Engrami counts, per day/)
  assert.match(read('en'), /is public/)
  assert.doesNotMatch(plainText(legalRichText(reviewsLegalTexts.fr.privacy.body)), /par jour/)
})

void test('legal: a privacy page still holding the 2026-12-24 texts gets the statistics; the terms, unchanged, are left alone', async () => {
  const held = (l: 'fr' | 'en', k: 'legalNotice' | 'terms' | 'privacy') => ({
    title: reviewsLegalTexts[l][k].title,
    body: legalRichText(reviewsLegalTexts[l][k].body),
    ...(k === 'terms' ? { version: '2026-12-24' } : {}),
  })
  const handEdited = JSON.parse(
    JSON.stringify(held('en', 'privacy').body).replace('Account', 'Accounts'),
  ) as unknown
  const pages: Record<string, Record<string, unknown>> = {
    fr: {
      legalNotice: held('fr', 'legalNotice'),
      terms: held('fr', 'terms'),
      privacy: held('fr', 'privacy'),
    },
    en: {
      legalNotice: held('en', 'legalNotice'),
      terms: held('en', 'terms'),
      privacy: { ...held('en', 'privacy'), body: handEdited },
    },
  }
  const written: Record<string, Record<string, { body?: unknown }>> = {}
  const payload = {
    findGlobal: async ({ locale }: { locale: 'fr' | 'en' }) => pages[locale],
    updateGlobal: async ({
      locale,
      data,
    }: {
      locale: string
      data: Record<string, { body?: unknown }>
    }) => {
      written[locale] = data
      return data
    },
  } as unknown as Parameters<typeof replacePlaceholderLegalPages>[0]
  const wrote = (locale: string, key: string) => written[locale]?.[key]
  assert.deepEqual(await replacePlaceholderLegalPages(payload), ['fr:privacy'])
  assert.match(plainText(wrote('fr', 'privacy')?.body), /Statistiques des decks/)
  assert.equal(wrote('fr', 'terms'), undefined)
  assert.equal(wrote('en', 'privacy'), undefined)

  // The EN privacy page, back to the 2026-12-24 text, is upgraded too.
  pages['en'] = { ...pages['en'], privacy: held('en', 'privacy') }
  assert.deepEqual(await replacePlaceholderLegalPages(payload), ['fr:privacy', 'en:privacy'])
  // The upgrade adds the statistics and keeps the reviews' paragraphs.
  const upgraded = plainText(wrote('en', 'privacy')?.body)
  assert.match(upgraded, /Deck statistics: Engrami counts/)
  assert.match(upgraded, /account deleted/)
})

void test('legal: a 2026-12-24 page with a hand-edited title gets the new body and keeps its title', async () => {
  const pages: Record<string, Record<string, unknown>> = {}
  for (const locale of ['fr', 'en'] as const) {
    pages[locale] = {}
    for (const key of legalPageKeys)
      pages[locale][key] = {
        title:
          key === 'privacy'
            ? `Ma ${reviewsLegalTexts[locale][key].title}`
            : reviewsLegalTexts[locale][key].title,
        body: legalRichText(reviewsLegalTexts[locale][key].body),
      }
  }
  const written: Record<string, Record<string, { title?: string; body?: unknown }>> = {}
  const payload = {
    findGlobal: async ({ locale }: { locale: 'fr' | 'en' }) => pages[locale],
    updateGlobal: async ({
      locale,
      data,
    }: {
      locale: string
      data: Record<string, { title?: string; body?: unknown }>
    }) => {
      written[locale] = data
      return data
    },
  } as unknown as Parameters<typeof replacePlaceholderLegalPages>[0]
  await replacePlaceholderLegalPages(payload)
  for (const locale of ['fr', 'en'] as const) {
    const privacy = written[locale]?.['privacy']
    assert.ok(privacy, locale)
    assert.equal(privacy.title, `Ma ${reviewsLegalTexts[locale].privacy.title}`, locale)
    assert.match(
      plainText(privacy.body),
      locale === 'fr' ? /Statistiques des decks/ : /Deck statistics/,
    )
  }
  assert.match(plainText(written['en']?.['privacy']?.body), /account deleted/)
})
