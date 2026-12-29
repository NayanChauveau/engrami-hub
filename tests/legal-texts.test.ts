import assert from 'node:assert/strict'
import { test } from 'node:test'
import { legalLabels, legalPageKeys, legalSlugs } from '../src/core/i18n/legal'
import {
  analyticsLegalTexts,
  earlierLegalTexts,
  engramiLegalTexts,
  errorTrackingLegalTexts,
  googleLegalTexts,
  keptDecksLegalTexts,
  LEGAL_TEXTS_VERSION,
  legalRichText,
  plainText,
  previousLegalTexts,
  replacePlaceholderLegalPages,
  reportsLegalTexts,
  statsLegalTexts,
  tagsLegalTexts,
} from '../src/site/legal-texts'
import { legalPlaceholders } from '../src/site/legal-placeholders'
import { activeErrorTracking } from '../src/core/errors/tracking'
import { devOrigin, site } from '../src/core/site'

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
  // One run takes the 2026-11-30 texts straight to the current ones.
  assert.match(plainText(wrote('fr', 'terms')?.body), /compte supprimé/)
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
  assert.doesNotMatch(plainText(legalRichText(keptDecksLegalTexts.fr.privacy.body)), /par jour/)
})

void test('legal: a privacy page still holding the 2026-12-26 texts gets the statistics, and its terms the tags paragraph; a hand-edited page is left alone', async () => {
  const held = (l: 'fr' | 'en', k: 'legalNotice' | 'terms' | 'privacy') => ({
    title: keptDecksLegalTexts[l][k].title,
    body: legalRichText(keptDecksLegalTexts[l][k].body),
    ...(k === 'terms' ? { version: '2026-12-26' } : {}),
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
  assert.deepEqual(await replacePlaceholderLegalPages(payload), [
    'fr:terms',
    'fr:privacy',
    'en:terms',
  ])
  assert.match(plainText(wrote('fr', 'privacy')?.body), /Statistiques des decks/)
  assert.match(plainText(wrote('fr', 'terms')?.body), /Les tags d’un deck/)
  assert.equal(wrote('en', 'privacy'), undefined)

  // The EN privacy page, back to the 2026-12-26 text, is upgraded too.
  pages['en'] = { ...pages['en'], privacy: held('en', 'privacy') }
  assert.deepEqual(await replacePlaceholderLegalPages(payload), [
    'fr:terms',
    'fr:privacy',
    'en:terms',
    'en:privacy',
  ])
  // The upgrade adds the statistics and keeps the reviews' and kept decks' paragraphs.
  const upgraded = plainText(wrote('en', 'privacy')?.body)
  assert.match(upgraded, /Deck statistics: Engrami counts/)
  assert.match(upgraded, /account deleted/)
  assert.match(upgraded, /Your handle and the decks you published stay/)
})

void test('legal: a 2026-12-26 page with a hand-edited title gets the new body and keeps its title', async () => {
  const pages: Record<string, Record<string, unknown>> = {}
  for (const locale of ['fr', 'en'] as const) {
    pages[locale] = {}
    for (const key of legalPageKeys)
      pages[locale][key] = {
        title:
          key === 'privacy'
            ? `Ma ${keptDecksLegalTexts[locale][key].title}`
            : keptDecksLegalTexts[locale][key].title,
        body: legalRichText(keptDecksLegalTexts[locale][key].body),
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
    assert.equal(privacy.title, `Ma ${keptDecksLegalTexts[locale].privacy.title}`, locale)
    assert.match(
      plainText(privacy.body),
      locale === 'fr' ? /Statistiques des decks/ : /Deck statistics/,
    )
  }
  assert.match(plainText(written['en']?.['privacy']?.body), /account deleted/)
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
  const same = (a: Texts, b: Texts, l: 'fr' | 'en', k: 'terms' | 'privacy') =>
    plainText(legalRichText(a[l][k].body)) === plainText(legalRichText(b[l][k].body))
  for (const v of earlierLegalTexts) {
    const { replaced, written } = await run(pagesOf(v, '2026-11-30'))
    // Every page whose text changed since `v` moves; one the newer texts left alone stays.
    const moved = (['fr', 'en'] as const).flatMap((l) =>
      (['terms', 'privacy'] as const)
        .filter((k) => !same(v, engramiLegalTexts, l, k))
        .map((k) => `${l}:${k}`),
    )
    assert.ok(moved.includes('fr:privacy'))
    assert.deepEqual(replaced, moved)
    for (const l of ['fr', 'en'] as const) {
      const pagesWritten = written[l]
      assert.ok(pagesWritten)
      if (moved.includes(`${l}:terms`))
        assert.equal(pagesWritten['terms']?.version, LEGAL_TEXTS_VERSION)
      for (const k of ['terms', 'privacy'] as const)
        if (moved.includes(`${l}:${k}`))
          assert.equal(
            plainText(pagesWritten[k]?.body),
            plainText(legalRichText(engramiLegalTexts[l][k].body)),
          )
    }
  }
  assert.deepEqual((await run(pagesOf(engramiLegalTexts, LEGAL_TEXTS_VERSION))).replaced, [])

  const latest = earlierLegalTexts.at(-1)
  assert.ok(latest)
  const pages = pagesOf(latest, '2026-12-26')
  const privacy = pages['fr']?.['privacy'] as { body: unknown }
  privacy.body = JSON.parse(JSON.stringify(privacy.body).replace('Auteurs', 'Autrices')) as unknown
  const { replaced } = await run(pages)
  assert.equal(replaced.includes('fr:privacy'), false)
  assert.equal(replaced.includes('en:privacy'), true)
})

void test('legal: sign-in with Google, in the privacy policy, FR and EN; only the verified address is kept', () => {
  const read = (l: 'fr' | 'en') => plainText(legalRichText(engramiLegalTexts[l].privacy.body))
  assert.match(read('fr'), /Connexion avec Google/)
  assert.match(read('fr'), /Seule l’adresse e-mail vérifiée par Google est conservée/)
  assert.match(read('en'), /Sign-in with Google/)
  assert.match(read('en'), /Only the email address Google verified is kept/)
  // Right after the account paragraph.
  const fr = engramiLegalTexts.fr.privacy.body
  const account = fr.findIndex((b) => typeof b === 'string' && b.startsWith('Compte :'))
  const next = fr[account + 1]
  assert.ok(typeof next === 'string' && next.startsWith('Connexion avec Google'))
  assert.doesNotMatch(plainText(legalRichText(statsLegalTexts.fr.privacy.body)), /Google/)
  // The Google texts leave the terms as they were.
  assert.deepEqual(googleLegalTexts.fr.terms, statsLegalTexts.fr.terms)
  assert.deepEqual(googleLegalTexts.en.terms, statsLegalTexts.en.terms)
})

void test('legal: a privacy page still holding the 2026-12-27 texts gets the Google paragraph', async () => {
  const pages: Record<string, Record<string, unknown>> = {}
  for (const locale of ['fr', 'en'] as const) {
    pages[locale] = {}
    for (const key of legalPageKeys)
      pages[locale][key] = {
        title: statsLegalTexts[locale][key].title,
        body: legalRichText(statsLegalTexts[locale][key].body),
        ...(key === 'terms' ? { version: LEGAL_TEXTS_VERSION } : {}),
      }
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
  assert.deepEqual(await replacePlaceholderLegalPages(payload), [
    'fr:terms',
    'fr:privacy',
    'en:terms',
    'en:privacy',
  ])
  assert.match(plainText(written['fr']?.['privacy']?.body), /Connexion avec Google/)
  assert.match(plainText(written['en']?.['privacy']?.body), /Deck statistics/)
})

void test('legal: tag proposals, in the terms and the privacy policy, FR and EN', () => {
  const read = (l: 'fr' | 'en', k: 'terms' | 'privacy') =>
    plainText(legalRichText(engramiLegalTexts[l][k].body))
  assert.match(read('fr', 'terms'), /Les tags d’un deck sont choisis par son auteur/)
  assert.match(read('fr', 'terms'), /trois personnes différentes/)
  assert.match(read('fr', 'privacy'), /Propositions de tags/)
  assert.match(read('en', 'terms'), /A deck’s tags are chosen by its author/)
  assert.match(read('en', 'terms'), /three different people/)
  assert.match(read('en', 'privacy'), /Tag proposals/)
  // French says « tags », as the site and the guide do.
  for (const k of ['terms', 'privacy'] as const) assert.doesNotMatch(read('fr', k), /étiquette/i, k)
  // In the deck section, before the reviews; the Google paragraph is still there.
  const terms = engramiLegalTexts.fr.terms.body
  const tags = terms.findIndex((b) => typeof b === 'string' && b.startsWith('Les tags d’un deck'))
  const reviews = terms.findIndex((b) => typeof b === 'object' && b.h === 'Avis sur les decks')
  assert.ok(tags > 0 && tags < reviews)
  assert.match(read('fr', 'privacy'), /Connexion avec Google/)
  assert.doesNotMatch(
    plainText(legalRichText(googleLegalTexts.fr.terms.body)),
    /Les tags d’un deck/,
  )
})

void test('legal: the tags sentences say exactly what the site does', () => {
  const read = (l: 'fr' | 'en', k: 'terms' | 'privacy') =>
    plainText(legalRichText(engramiLegalTexts[l][k].body))
  // The author's choice uses the button's word (« Refuser », "Reject"), and the block.
  assert.match(
    read('fr', 'terms'),
    /l’auteur les accepte ou les refuse, et peut bloquer un tag pour son deck/,
  )
  assert.match(
    read('en', 'terms'),
    /the author accepts or rejects them, and can block a tag for their deck/,
  )
  assert.doesNotMatch(read('en', 'terms'), /dismiss/)
  // A proposal shows by itself at three proposers, unless blocked or banned; a full deck waits.
  assert.match(
    read('fr', 'terms'),
    /lorsque trois personnes différentes l’ont faite, sauf si l’auteur a bloqué ce tag pour son deck ou si Engrami l’a banni ; tant que le deck affiche déjà 10 tags, elle attend qu’une place se libère/,
  )
  assert.match(
    read('en', 'terms'),
    /once three different people have made it, unless the author blocked that tag for the deck or Engrami banned it; while the deck already shows 10 tags, it waits for a free place/,
  )
  // Moderation: removed from a deck, merged, banned.
  assert.match(
    read('fr', 'terms'),
    /Engrami peut retirer un tag d’un deck, fusionner deux tags ou bannir un tag/,
  )
  assert.match(
    read('en', 'terms'),
    /Engrami may remove a tag from a deck, merge two tags or ban a tag/,
  )
  // When a proposal is erased: once settled, with a ban, with the account or the deck.
  assert.match(
    read('fr', 'privacy'),
    /La proposition est effacée dès qu’elle est réglée \(le tag s’affiche, l’auteur la refuse ou la personne la retire\), quand le tag est banni, ou avec le compte ou le deck\./,
  )
  assert.match(
    read('en', 'privacy'),
    /The proposal is erased once it is settled \(the tag shows, the author rejects it or the person withdraws it\), when the tag is banned, or with the account or the deck\./,
  )
})

void test('legal: a page still holding the Google texts gets the tags paragraphs and the new terms version', async () => {
  const pages: Record<string, Record<string, unknown>> = {}
  for (const locale of ['fr', 'en'] as const) {
    pages[locale] = {}
    for (const key of legalPageKeys)
      pages[locale][key] = {
        title: googleLegalTexts[locale][key].title,
        body: legalRichText(googleLegalTexts[locale][key].body),
        ...(key === 'terms' ? { version: '2026-12-26' } : {}),
      }
  }
  const written: Record<string, Record<string, { body?: unknown; version?: unknown }>> = {}
  const payload = {
    findGlobal: async ({ locale }: { locale: 'fr' | 'en' }) => pages[locale],
    updateGlobal: async ({
      locale,
      data,
    }: {
      locale: string
      data: Record<string, { body?: unknown; version?: unknown }>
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
  assert.match(plainText(written['fr']['terms'].body), /Les tags d’un deck/)
  assert.match(plainText(written['en']?.['privacy']?.body), /Tag proposals/)
  assert.match(plainText(written['en']?.['privacy']?.body), /Sign-in with Google/)
})

void test('legal: the audience measurement (Umami), in the privacy policy, FR and EN; the terms do not change', () => {
  const read = (l: 'fr' | 'en') => plainText(legalRichText(analyticsLegalTexts[l].privacy.body))
  const fr = read('fr')
  const en = read('en')
  // What the infra's Umami does (infra-traefik README, « Statistiques (Umami) »).
  assert.match(fr, /Engrami utilise Umami, installé sur le serveur de l’éditeur, sans cookie/)
  assert.match(
    fr,
    /page vue, site d’origine, campagne .*navigateur, système, type d’appareil, taille d’écran, langue, pays et région/,
  )
  assert.match(fr, /L’adresse IP sert seulement à déduire le pays et n’est pas conservée/)
  assert.match(fr, /identifiant technique qui change chaque mois/)
  assert.match(
    fr,
    /Les statistiques de visite sont conservées 25 mois, puis supprimées automatiquement\./,
  )
  assert.match(fr, /à en assurer la sécurité et à mesurer sa fréquentation \(intérêt légitime\)/)
  assert.match(
    fr,
    /Engrami n’utilise ni publicité, ni cookie de suivi\. Les seuls cookies sont ceux nécessaires à la connexion\./,
  )
  assert.doesNotMatch(fr, /ni mesure d’audience/)
  assert.match(en, /Engrami uses Umami, installed on the publisher’s own server, without cookies/)
  assert.match(
    en,
    /page viewed, referring site, campaign .*browser, operating system, device type, screen size, language, country and region/,
  )
  assert.match(en, /The IP address is only used to infer the country and is not stored/)
  assert.match(en, /technical identifier that changes every month/)
  assert.match(en, /Visit statistics are kept for 25 months, then deleted automatically\./)
  assert.match(en, /to keep it secure and measure its audience \(legitimate interest\)/)
  assert.match(
    en,
    /Engrami uses no advertising and no tracking cookie\. The only cookies are those needed to stay signed in\./,
  )
  assert.doesNotMatch(en, /no audience measurement/)
  // Each sentence once, in its section; nothing else of the tags texts lost.
  for (const l of ['fr', 'en'] as const) {
    const before = tagsLegalTexts[l].privacy.body
    const after = analyticsLegalTexts[l].privacy.body
    assert.equal(after.length, before.length + 2)
    assert.deepEqual(analyticsLegalTexts[l].terms, tagsLegalTexts[l].terms)
    assert.deepEqual(analyticsLegalTexts[l].legalNotice, tagsLegalTexts[l].legalNotice)
  }
  const section = (body: typeof analyticsLegalTexts.fr.privacy.body, start: string) => {
    const at = body.findIndex((b) => typeof b === 'string' && b.startsWith(start))
    const heading = body.slice(0, at).findLast((b) => typeof b !== 'string')
    return heading && typeof heading !== 'string' ? heading.h : null
  }
  assert.equal(
    section(analyticsLegalTexts.fr.privacy.body, 'Mesure d’audience'),
    'Données traitées',
  )
  assert.equal(
    section(analyticsLegalTexts.fr.privacy.body, 'Les statistiques de visite'),
    'Durées de conservation',
  )
  assert.equal(
    section(analyticsLegalTexts.en.privacy.body, 'Audience measurement'),
    'Data processed',
  )
  assert.equal(section(analyticsLegalTexts.en.privacy.body, 'Visit statistics'), 'Retention')
})

void test('legal: a page still holding the tags texts gets the audience measurement in its privacy policy, and the reports procedure in its terms, which move to 2026-12-30', async () => {
  const pages: Record<string, Record<string, unknown>> = {}
  for (const locale of ['fr', 'en'] as const) {
    pages[locale] = {}
    for (const key of legalPageKeys)
      pages[locale][key] = {
        title: tagsLegalTexts[locale][key].title,
        body: legalRichText(tagsLegalTexts[locale][key].body),
        ...(key === 'terms' ? { version: '2026-12-28' } : {}),
      }
  }
  const written: Record<string, Record<string, { body?: unknown; version?: unknown }>> = {}
  const payload = {
    findGlobal: async ({ locale }: { locale: 'fr' | 'en' }) => pages[locale],
    updateGlobal: async ({
      locale,
      data,
    }: {
      locale: string
      data: Record<string, { body?: unknown; version?: unknown }>
    }) => {
      written[locale] = data
      return data
    },
  } as unknown as Parameters<typeof replacePlaceholderLegalPages>[0]
  assert.equal(LEGAL_TEXTS_VERSION, '2026-12-30')
  assert.deepEqual(await replacePlaceholderLegalPages(payload), [
    'fr:terms',
    'fr:privacy',
    'en:terms',
    'en:privacy',
  ])
  assert.equal(written['fr']?.['terms']?.version, '2026-12-30')
  assert.match(plainText(written['fr']['privacy']?.body), /Engrami utilise Umami/)
  assert.match(plainText(written['en']?.['privacy']?.body), /Tag proposals/)
  // A privacy page edited by hand is left alone.
  const edited = pages['fr']?.['privacy'] as { body: unknown }
  edited.body = JSON.parse(JSON.stringify(edited.body).replace('Auteurs', 'Autrices')) as unknown
  assert.deepEqual(await replacePlaceholderLegalPages(payload), [
    'fr:terms',
    'en:terms',
    'en:privacy',
  ])
})

void test('legal: the deck reports procedure in the terms, and what a report keeps in the privacy policy, FR and EN', () => {
  const read = (l: 'fr' | 'en', k: 'terms' | 'privacy') =>
    plainText(legalRichText(engramiLegalTexts[l][k].body))
  const frTerms = read('fr', 'terms')
  assert.match(frTerms, /Signaler un contenu/)
  assert.match(frTerms, /« Signaler ce deck »/)
  assert.match(frTerms, /bonjour@engrami\.app en indiquant l’adresse de la page/)
  assert.match(frTerms, /examiné rapidement/)
  assert.match(frTerms, /le deck est masqué/)
  assert.match(frTerms, /peut la contester/)
  assert.match(
    frTerms,
    /publie de nouveau des contenus contrefaisants ou illicites peut être supprimé/,
  )
  assert.match(frTerms, /la source des images et des sons/)
  // The author's guarantee of the rights is still there.
  assert.match(
    frTerms,
    /garantit disposer des droits nécessaires sur leur contenu \(textes, images, sons\)/,
  )
  assert.doesNotMatch(frTerms, /Tout contenu peut être signalé à/)
  const enTerms = read('en', 'terms')
  assert.match(enTerms, /Reporting content/)
  assert.match(enTerms, /“Report this deck”/)
  assert.match(enTerms, /reviewed promptly/)
  assert.match(enTerms, /can contest it/)
  assert.match(enTerms, /again publishes infringing or illegal content may be deleted/)
  assert.match(enTerms, /hold the necessary rights to the content \(text, images, sounds\)/)
  const frPrivacy = read('fr', 'privacy')
  assert.match(frPrivacy, /Signalements de decks/)
  assert.match(frPrivacy, /Seul l’éditeur les voit/)
  assert.match(frPrivacy, /au plus tard 180 jours/)
  assert.match(frPrivacy, /un an après avoir été traité/)
  const enPrivacy = read('en', 'privacy')
  assert.match(enPrivacy, /Deck reports/)
  assert.match(enPrivacy, /at the latest 180 days/)
  assert.match(enPrivacy, /one year after it was settled/)
})

void test('legal: the error tracking (Sentry) in the privacy policy, FR and EN, and only there', () => {
  const read = (l: 'fr' | 'en') => plainText(legalRichText(engramiLegalTexts[l].privacy.body))
  const fr = read('fr')
  assert.match(fr, /Erreurs techniques : quand une page ou le serveur rencontre une erreur/)
  assert.match(fr, /ni votre adresse IP, ni votre adresse e-mail, ni vos cookies ne sont transmis/)
  assert.match(
    fr,
    /Sentry \(Functional Software, Inc\.\), qui les héberge dans l’Union européenne, à Francfort/,
  )
  assert.match(
    fr,
    /cadre de protection des données entre l’Union européenne et les États-Unis ou sur les clauses contractuelles types/,
  )
  assert.match(fr, /Aucune autre donnée n’est transférée hors de l’Union européenne\./)
  assert.doesNotMatch(fr, /Aucune donnée n’est transférée hors/)
  assert.match(fr, /90 jours au plus chez Sentry/)
  assert.match(fr, /à corriger ses erreurs et à mesurer sa fréquentation \(intérêt légitime\)/)
  const en = read('en')
  assert.match(en, /Technical errors: when a page or the server runs into an error/)
  assert.match(en, /neither your IP address, nor your email address, nor your cookies are sent/)
  assert.match(
    en,
    /Sentry \(Functional Software, Inc\.\), which hosts them in the European Union, in Frankfurt/,
  )
  assert.match(
    en,
    /EU–US Data Privacy Framework or on the European Commission’s standard contractual clauses/,
  )
  assert.match(en, /No other data is transferred outside the European Union\./)
  assert.doesNotMatch(en, /No data is transferred outside/)
  assert.match(en, /at most 90 days at Sentry/)
  const section = (body: typeof engramiLegalTexts.fr.privacy.body, start: string) => {
    const at = body.findIndex((b) => typeof b === 'string' && b.startsWith(start))
    assert.ok(at >= 0, start)
    const heading = body.slice(0, at).findLast((b) => typeof b !== 'string')
    return heading && typeof heading !== 'string' ? heading.h : null
  }
  const frBody = engramiLegalTexts.fr.privacy.body
  const enBody = engramiLegalTexts.en.privacy.body
  assert.equal(section(frBody, 'Erreurs techniques :'), 'Données traitées')
  assert.equal(section(frBody, 'Les erreurs techniques sont conservées'), 'Durées de conservation')
  assert.equal(section(frBody, 'Functional Software, Inc. étant'), 'Destinataires')
  assert.equal(section(enBody, 'Technical errors:'), 'Data processed')
  assert.equal(section(enBody, 'Technical errors are kept'), 'Retention')
  assert.equal(section(enBody, 'As Functional Software'), 'Recipients')
  // The error tracking is a version of its own; later versions (src/site/legal-texts.ts) build on it.
  assert.ok(earlierLegalTexts.includes(errorTrackingLegalTexts))
  for (const l of ['fr', 'en'] as const) {
    assert.equal(
      errorTrackingLegalTexts[l].privacy.body.length,
      reportsLegalTexts[l].privacy.body.length + 3,
    )
    assert.deepEqual(errorTrackingLegalTexts[l].terms, reportsLegalTexts[l].terms)
    assert.deepEqual(errorTrackingLegalTexts[l].legalNotice, reportsLegalTexts[l].legalNotice)
  }
  assert.ok(earlierLegalTexts.includes(reportsLegalTexts))
})

void test('legal: a page still holding the reports texts gets the error tracking in its privacy policy; the terms keep 2026-12-30', async () => {
  const pages: Record<string, Record<string, unknown>> = {}
  for (const locale of ['fr', 'en'] as const) {
    pages[locale] = {}
    for (const key of legalPageKeys)
      pages[locale][key] = {
        title: reportsLegalTexts[locale][key].title,
        body: legalRichText(reportsLegalTexts[locale][key].body),
        ...(key === 'terms' ? { version: '2026-12-30' } : {}),
      }
  }
  const written: Record<string, Record<string, { body?: unknown; version?: unknown }>> = {}
  const payload = {
    findGlobal: async ({ locale }: { locale: 'fr' | 'en' }) => pages[locale],
    updateGlobal: async ({
      locale,
      data,
    }: {
      locale: string
      data: Record<string, { body?: unknown; version?: unknown }>
    }) => {
      written[locale] = data
      return data
    },
  } as unknown as Parameters<typeof replacePlaceholderLegalPages>[0]
  assert.equal(LEGAL_TEXTS_VERSION, '2026-12-30')
  assert.deepEqual(await replacePlaceholderLegalPages(payload), ['fr:privacy', 'en:privacy'])
  assert.equal(written['fr']?.['terms'], undefined)
  assert.match(plainText(written['fr']?.['privacy']?.body), /Functional Software, Inc\./)
  assert.match(plainText(written['en']?.['privacy']?.body), /Functional Software, Inc\./)
})

void test('legal: the policy names Sentry because site.config.json turns it on, for the site’s own domain only', () => {
  assert.ok(site.errorTracking?.dsn.includes('.ingest.de.sentry.io/'))
  const own = `https://${site.identity.domain}`
  const on = activeErrorTracking(site, { NODE_ENV: 'production', APP_URL: own })
  assert.equal(on?.origin, 'https://o4512678710870016.ingest.de.sentry.io')
  assert.equal(activeErrorTracking(site, { NODE_ENV: 'production', APP_URL: devOrigin }), null)
  assert.equal(activeErrorTracking(site, { NODE_ENV: 'development', APP_URL: own }), null)
})
