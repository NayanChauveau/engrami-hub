// The card suggestions in the privacy policy (src/site/legal-texts.ts, suggestionsLegalTexts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { legalPageKeys } from '../src/core/i18n/legal'
import {
  earlierLegalTexts,
  engramiLegalTexts,
  errorTrackingLegalTexts,
  LEGAL_TEXTS_VERSION,
  legalRichText,
  plainText,
  replacePlaceholderLegalPages,
  reportsLegalTexts,
  suggestionsLegalTexts,
} from '../src/site/legal-texts'

void test('legal: the card suggestions, in the privacy policy, FR and EN: what is kept, what is public, the abuse report, the retention', () => {
  const read = (l: 'fr' | 'en') => plainText(legalRichText(engramiLegalTexts[l].privacy.body))
  const fr = read('fr')
  assert.match(fr, /Suggestions de corrections/)
  assert.match(fr, /issue publique/)
  assert.match(fr, /Rien d’autre de vous n’est publié : ni votre compte, ni votre adresse e-mail/)
  assert.match(fr, /le nom que vous avez saisi/)
  assert.match(fr, /ne garde pas le texte que vous proposez/)
  assert.match(fr, /l’identifiant de la note, le champ concerné, le lien avec votre compte/)
  assert.match(fr, /note facultative que seul l’éditeur voit/)
  assert.match(fr, /empêcher votre compte de suggérer des corrections/)
  assert.match(fr, /le lien avec votre compte est effacé 90 jours après son envoi/)
  assert.match(fr, /supprimée un an après l’envoi/)
  assert.match(fr, /le jeton de votre compte GitHub n’est jamais conservé/)
  assert.match(
    fr,
    /l’identifiant numérique GitHub du propriétaire, la branche par défaut du dépôt et le fait qu’il soit privé/,
  )
  assert.match(fr, /Ne plus recevoir les corrections/)
  const en = read('en')
  assert.match(en, /the token of your GitHub account is never kept/)
  assert.match(
    en,
    /the owner’s numeric GitHub identifier, the repository’s default branch and whether it is private/,
  )
  assert.match(en, /Stop receiving corrections/)
  assert.match(en, /Suggested fixes/)
  assert.match(en, /public issue/)
  assert.match(en, /Nothing else about you is published: not your account, not your email address/)
  assert.match(en, /the name you typed/)
  assert.match(en, /does not keep the text you propose/)
  assert.match(en, /note identifier, field concerned, the link to your account/)
  assert.match(en, /optional note that only the publisher sees/)
  assert.match(en, /stop your account from suggesting fixes/)
  assert.match(en, /link to your account is erased 90 days after it was sent/)
  assert.match(en, /deleted one year after it was sent/)
  // Each paragraph once, in its section; the rest of the reports texts is untouched.
  const section = (body: typeof errorTrackingLegalTexts.fr.privacy.body, start: string) => {
    const at = body.findIndex((b) => typeof b === 'string' && b.startsWith(start))
    const heading = body.slice(0, at).findLast((b) => typeof b !== 'string')
    return heading && typeof heading !== 'string' ? heading.h : null
  }
  for (const l of ['fr', 'en'] as const) {
    assert.equal(
      suggestionsLegalTexts[l].privacy.body.length,
      errorTrackingLegalTexts[l].privacy.body.length + 4,
    )
    assert.deepEqual(suggestionsLegalTexts[l].terms, errorTrackingLegalTexts[l].terms)
    assert.deepEqual(suggestionsLegalTexts[l].legalNotice, errorTrackingLegalTexts[l].legalNotice)
  }
  assert.equal(
    section(suggestionsLegalTexts.fr.privacy.body, 'Suggestions de corrections'),
    section(suggestionsLegalTexts.fr.privacy.body, 'Signalements de decks'),
  )
  assert.equal(
    section(suggestionsLegalTexts.fr.privacy.body, 'Pour une suggestion de correction'),
    'Durées de conservation',
  )
  assert.equal(section(suggestionsLegalTexts.en.privacy.body, 'For a suggested fix'), 'Retention')
  assert.equal(engramiLegalTexts, suggestionsLegalTexts)
  assert.ok(earlierLegalTexts.includes(errorTrackingLegalTexts))
  // The terms keep their version: only the privacy policy changes.
  assert.equal(LEGAL_TEXTS_VERSION, '2026-12-30')
})

void test('legal: a page still holding the reports texts gets the error tracking and the suggestions in its privacy policy only; the terms keep their version', async () => {
  assert.ok(earlierLegalTexts.includes(reportsLegalTexts))
  const pages: Record<string, Record<string, unknown>> = {}
  for (const locale of ['fr', 'en'] as const) {
    pages[locale] = {}
    for (const key of legalPageKeys)
      pages[locale][key] = {
        title: reportsLegalTexts[locale][key].title,
        body: legalRichText(reportsLegalTexts[locale][key].body),
        ...(key === 'terms' ? { version: LEGAL_TEXTS_VERSION } : {}),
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
  assert.deepEqual(await replacePlaceholderLegalPages(payload), ['fr:privacy', 'en:privacy'])
  assert.equal(written['fr']?.['terms'], undefined)
  assert.match(plainText(written['fr']?.['privacy']?.body), /Functional Software, Inc\./)
  assert.match(plainText(written['en']?.['privacy']?.body), /Functional Software, Inc\./)
  assert.match(plainText(written['fr']?.['privacy']?.body), /Suggestions de corrections/)
  assert.match(plainText(written['en']?.['privacy']?.body), /Suggested fixes/)
  // A privacy page edited by hand is left alone.
  const edited = pages['fr']?.['privacy'] as { body: unknown }
  edited.body = JSON.parse(JSON.stringify(edited.body).replace('Auteurs', 'Autrices')) as unknown
  assert.deepEqual(await replacePlaceholderLegalPages(payload), ['en:privacy'])
})
