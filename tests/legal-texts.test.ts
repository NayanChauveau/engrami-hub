import assert from 'node:assert/strict'
import { test } from 'node:test'
import { legalLabels, legalPageKeys, legalSlugs } from '../src/core/i18n/legal'
import {
  earlierLegalTexts,
  engramiLegalTexts,
  LEGAL_TEXTS_VERSION,
  legalRichText,
  previousLegalTexts,
  plainText,
  replacePlaceholderLegalPages,
} from '../src/site/legal-texts'
import { legalPlaceholders } from '../src/site/legal-placeholders'

void test('legal: terms of use, not terms of sale', () => {
  // legal.terms: 'use' of site.config.json.
  assert.equal(legalSlugs.fr.terms, 'conditions-generales-d-utilisation')
  assert.equal(legalSlugs.en.terms, 'terms-of-use')
  assert.equal(legalLabels.fr.terms, 'Conditions générales d’utilisation')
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
    { locale: 'fr', keys: ['legalNotice', 'terms'], version: LEGAL_TEXTS_VERSION },
    { locale: 'en', keys: ['legalNotice', 'terms', 'privacy'], version: LEGAL_TEXTS_VERSION },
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
  assert.equal(written['fr']?.['terms']?.version, LEGAL_TEXTS_VERSION)
  assert.equal(written['en']?.['terms']?.version, LEGAL_TEXTS_VERSION)

  type Written = { title?: string; body?: unknown } | undefined
  const wrote = (locale: string, key: string): Written =>
    (written[locale] as Record<string, Written> | undefined)?.[key]
  // An upgraded page holds the new heading.
  assert.match(plainText(wrote('fr', 'terms')?.body), /Avis sur les decks/)
  // One run takes the oldest texts straight to the current ones.
  assert.match(plainText(wrote('fr', 'terms')?.body), /compte supprimé/)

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

void test('legal: decks stay after account deletion, in the terms and the privacy policy, FR and EN', () => {
  const read = (l: 'fr' | 'en', k: 'terms' | 'privacy') =>
    plainText(legalRichText(engramiLegalTexts[l][k].body))
  const frTerms = read('fr', 'terms')
  assert.match(frTerms, /reste disponible après la suppression du compte/)
  assert.match(frTerms, /compte supprimé/)
  assert.match(frTerms, /bonjour@engrami\.app/)
  const frPrivacy = read('fr', 'privacy')
  assert.match(frPrivacy, /Votre pseudo et les decks que vous avez publiés restent/)
  assert.match(frPrivacy, /bonjour@engrami\.app/)
  const enTerms = read('en', 'terms')
  assert.match(enTerms, /stays available after its author’s account is deleted/)
  assert.match(enTerms, /account deleted/)
  assert.match(enTerms, /bonjour@engrami\.app/)
  const enPrivacy = read('en', 'privacy')
  assert.match(enPrivacy, /Your handle and the decks you published stay/)
  assert.match(enPrivacy, /bonjour@engrami\.app/)
  // The reviews paragraphs are still there.
  assert.match(frTerms, /Avis sur les decks/)
  assert.match(enTerms, /Reviews of decks/)
})

void test('legal: every earlier version is upgraded in one run; current and hand-edited pages are left alone', async () => {
  type Texts = typeof engramiLegalTexts
  const pagesOf = (texts: Texts, version: string) => {
    const built: Record<string, Record<string, unknown>> = {}
    for (const l of ['fr', 'en'] as const)
      built[l] = Object.fromEntries(
        legalPageKeys.map((k) => [
          k,
          {
            title: texts[l][k].title,
            body: legalRichText(texts[l][k].body),
            ...(k === 'terms' ? { version } : {}),
          },
        ]),
      )
    return built
  }
  const run = async (pages: Record<string, Record<string, unknown>>) => {
    const written: Record<string, Record<string, { version?: unknown; body?: unknown }>> = {}
    const payload = {
      findGlobal: async ({ locale }: { locale: 'fr' | 'en' }) => pages[locale],
      updateGlobal: async ({
        locale,
        data,
      }: {
        locale: string
        data: Record<string, { version?: unknown; body?: unknown }>
      }) => {
        written[locale] = data
        return data
      },
    } as unknown as Parameters<typeof replacePlaceholderLegalPages>[0]
    return { replaced: await replacePlaceholderLegalPages(payload), written }
  }
  for (const v of earlierLegalTexts) {
    const { replaced, written } = await run(pagesOf(v, '2026-11-30'))
    assert.deepEqual(replaced, ['fr:terms', 'fr:privacy', 'en:terms', 'en:privacy'])
    for (const l of ['fr', 'en'] as const) {
      const pagesWritten = written[l]
      assert.ok(pagesWritten)
      assert.equal(pagesWritten['terms']?.version, LEGAL_TEXTS_VERSION)
      for (const k of ['terms', 'privacy'] as const)
        assert.equal(
          plainText(pagesWritten[k]?.body),
          plainText(legalRichText(engramiLegalTexts[l][k].body)),
        )
    }
  }
  assert.deepEqual((await run(pagesOf(engramiLegalTexts, LEGAL_TEXTS_VERSION))).replaced, [])

  const latest = earlierLegalTexts.at(-1)
  assert.ok(latest)
  const pages = pagesOf(latest, '2026-12-24')
  const privacy = pages['fr']?.['privacy'] as { body: unknown }
  privacy.body = JSON.parse(JSON.stringify(privacy.body).replace('Auteurs', 'Autrices')) as unknown
  const { replaced } = await run(pages)
  assert.equal(replaced.includes('fr:privacy'), false)
  assert.equal(replaced.includes('fr:terms'), true)
})
