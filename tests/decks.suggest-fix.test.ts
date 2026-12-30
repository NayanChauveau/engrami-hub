import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cardRenderer, previewCSP } from '../src/modules/decks/adapters/preview/card-document'
import {
  cardSuggestionsUseCases,
  type CardSuggestionsDeps,
} from '../src/modules/decks/application/card-suggestions'
import { previewNoteCard } from '../src/modules/decks/application/note-preview'
import type { Notetype } from '../src/modules/decks/domain/preview'
import { parsePreviewNotePath, previewNotePath } from '../src/modules/decks/domain/serving'
import { suggestFixPath } from '../src/modules/decks/paths'
import { suggestFixRoute } from '../src/modules/decks/ui/suggest-fix-route'
import {
  draftProblem,
  refusalField,
  suggestionInput,
  suggestionSchema,
  type SuggestFixDraft,
} from '../src/modules/decks/ui/suggest-fix-forms'

// The suggestion page's plumbing: its addresses, the form's rules before any request, the note and
// its card as the use case reads them from the note index, and the note's preview document.

const draft = (over: Partial<SuggestFixDraft> = {}): SuggestFixDraft => ({
  field: 'Front',
  text: 'Capitale de la France',
  described: '',
  why: '',
  name: '',
  ...over,
})

void test('the suggestion page has an address per edition and per note', () => {
  assert.equal(
    suggestFixPath('fr', 'ada', 'demo-deck', 'capitales'),
    '/fr/d/ada/demo-deck/corriger?edition=capitales',
  )
  assert.equal(
    suggestFixPath('en', 'ada', 'demo-deck', 'capitales', 'a/b c'),
    '/en/d/ada/demo-deck/corriger?edition=capitales&note=a%2Fb%20c',
  )
})

void test('a note preview address round-trips, the guid percent-encoded', () => {
  const path = previewNotePath('ada', 'demo-deck', 'capitales', 'a/b%c', 'front', 'fr')
  assert.equal(path, '/preview/ada/demo-deck/capitales/note/a%2Fb%25c/front?locale=fr')
  assert.deepEqual(parsePreviewNotePath(path.split('?')[0] ?? ''), [
    'ada',
    'demo-deck',
    'capitales',
    'note',
    'a/b%c',
    'front',
  ])
})

void test('only the seven-segment note path is a note preview address', () => {
  assert.equal(parsePreviewNotePath('/preview/ada/demo-deck/capitales/0/front'), null)
  assert.equal(parsePreviewNotePath('/preview/ada/demo-deck/capitales/x/g/front'), null)
  assert.equal(parsePreviewNotePath('/preview/ada/demo-deck/capitales/note/g/front/more'), null)
  assert.equal(parsePreviewNotePath('/other/ada/demo-deck/capitales/note/g/front'), null)
  assert.equal(parsePreviewNotePath('/preview/ada/demo-deck/capitales/note/%E0%A4%A/front'), null)
})

void test('the form catches an empty, an unchanged or an overlong text before any request', () => {
  const current = 'Capitale de la France'
  assert.deepEqual(draftProblem(draft({ text: '  ' }), 'plain', current), {
    error: 'empty',
    field: 'text',
  })
  assert.deepEqual(draftProblem(draft(), 'plain', current), { error: 'unchanged', field: 'text' })
  assert.equal(draftProblem(draft({ text: 'Capitale de la Grèce' }), 'plain', current), null)
  assert.deepEqual(draftProblem(draft({ described: ' ' }), 'rich', undefined), {
    error: 'empty',
    field: 'described',
  })
  assert.deepEqual(draftProblem(draft({ text: 'ok', name: 'n'.repeat(61) }), 'plain', current), {
    error: 'too_long',
    field: 'name',
  })
  assert.deepEqual(draftProblem(draft({ text: 'ok', why: 'w'.repeat(1001) }), 'plain', current), {
    error: 'too_long',
    field: 'why',
  })
})

void test('a refusal is shown under the box it is about', () => {
  assert.equal(refusalField('unchanged', 'plain', draft()), 'text')
  assert.equal(refusalField('empty', 'rich', draft()), 'described')
  assert.equal(refusalField('unknown_media', 'formatted', draft()), 'text')
  assert.equal(refusalField('too_long', 'plain', draft({ name: 'n'.repeat(61) })), 'name')
  assert.equal(refusalField('too_long', 'plain', draft()), 'text')
  assert.equal(refusalField('rate_limited', 'plain', draft()), null)
  assert.equal(refusalField('note_changed', 'plain', draft()), null)
})

void test('the request carries the visible text for an editable field, the description for a rich one', () => {
  const plain = suggestionInput('capitales', 'abc', 'plain', draft({ text: 'Athènes', why: 'x' }))
  assert.deepEqual(plain, {
    edition: 'capitales',
    guid: 'abc',
    field: 'Front',
    text: 'Athènes',
    why: 'x',
    name: '',
  })
  const rich = suggestionInput('capitales', 'abc', 'rich', draft({ described: 'Corrige la date' }))
  assert.equal(rich.text, undefined)
  assert.equal(rich.described, 'Corrige la date')
  assert.equal(suggestionSchema.safeParse(plain).success, true)
  assert.equal(suggestionSchema.safeParse({ ...plain, guid: '' }).success, false)
  assert.equal(suggestionSchema.safeParse({ ...plain, text: 5 }).success, false)
})

const NOTETYPE: Notetype = {
  id: 'basic',
  name: 'Basique',
  kind: 'standard',
  fields: ['Front', 'Back'],
  templates: [{ name: 'Carte 1', front: '{{Front}}', back: '{{FrontSide}}<hr>{{Back}}' }],
  css: '',
}

/** The use case over a deck with one note and a link that works and takes suggestions (or not). */
function useCase(options: { linked?: boolean; published?: boolean; suggestions?: boolean } = {}) {
  const deps = {
    store: {
      target: (ref: { handle: string; deckId: string }, edition: string) =>
        Promise.resolve(
          options.published !== false && ref.deckId === 'demo-deck' && edition === 'capitales'
            ? { deck: 7, edition: 70, code: 'capitales', deckName: 'Capitales', version: '2026.12' }
            : null,
        ),
    },
    links: {
      forDeck: () =>
        Promise.resolve(
          options.linked === false
            ? null
            : {
                deck: 7,
                installation: 5,
                repositoryId: 9,
                owner: 'ada',
                name: 'capitales',
                broken: null,
                suggestions: options.suggestions ?? true,
              },
        ),
    },
    notes: {
      note: (_edition: number, guid: string) =>
        Promise.resolve(
          guid === 'abc123'
            ? {
                guid,
                notetype: 'basic',
                fields: [
                  ['Front', 'Capitale de la France'],
                  ['Back', 'Paris'],
                ] as const,
              }
            : null,
        ),
      notetypes: (_edition: number, ids: readonly string[]) =>
        Promise.resolve(ids.includes('basic') ? [NOTETYPE] : []),
    },
  }
  return cardSuggestionsUseCases(deps as unknown as CardSuggestionsDeps)
}
const REF = { handle: 'ada', deckId: 'demo-deck' }

void test('the page opens only for a published deck with a working link', async () => {
  assert.deepEqual(await useCase().access(REF, 'capitales'), {
    kind: 'open',
    code: 'capitales',
    deckName: 'Capitales',
    version: '2026.12',
  })
  assert.deepEqual(await useCase().access(REF, 'inconnue'), { kind: 'not_found' })
  assert.deepEqual(await useCase({ published: false }).access(REF, 'capitales'), {
    kind: 'not_found',
  })
  assert.deepEqual(await useCase({ suggestions: false }).access(REF, 'capitales'), {
    kind: 'not_linked',
  })
  assert.deepEqual(await useCase({ linked: false }).access(REF, 'capitales'), {
    kind: 'not_linked',
  })
})

void test('the note and its notetype come from the index, for a deck that takes suggestions', async () => {
  const card = await useCase().card(REF, 'capitales', 'abc123')
  assert.ok(card)
  assert.equal(card.notetype.name, 'Basique')
  assert.deepEqual(card.note.fields, { Front: 'Capitale de la France', Back: 'Paris' })
  assert.equal(await useCase().card(REF, 'capitales', 'nope'), null)
  assert.equal(await useCase({ linked: false }).card(REF, 'capitales', 'abc123'), null)
  assert.equal(await useCase({ published: false }).card(REF, 'capitales', 'abc123'), null)
})

void test('the note preview is the carousel document under the same policy, media of the edition only', async () => {
  const card = await useCase().card(REF, 'capitales', 'abc123')
  assert.ok(card)
  const render = cardRenderer('sha256-test')
  const labels = { lang: 'fr', image: 'i', audio: 'a', video: 'v' }
  const result = previewNoteCard({ origin: 'https://hub.test/', renderCard: render }, card, {
    handle: 'ada',
    deckId: 'demo-deck',
    edition: 'capitales',
    side: 'back',
    labels,
  })
  assert.ok(result.kind === 'card')
  assert.match(result.html, /Paris/)
  assert.equal(
    result.csp,
    previewCSP('https://hub.test/d/ada/demo-deck/capitales/media/', 'sha256-test'),
  )
  assert.match(result.csp, /sandbox allow-scripts/)
  assert.doesNotMatch(result.csp, /allow-same-origin/)
})

// The page's branches, in order (ui/suggest-fix-route.ts).
const DECK = { handle: 'ada', deckId: 'demo-deck', edition: 'capitales', published: true }
function route(over: Partial<Parameters<typeof suggestFixRoute>[0]> = {}) {
  const reads: string[] = []
  const result = suggestFixRoute({
    locale: 'fr',
    deck: DECK,
    note: undefined,
    signedIn: () => {
      reads.push('session')
      return Promise.resolve(true)
    },
    featureOn: true,
    access: () => {
      reads.push('access')
      return Promise.resolve('open')
    },
    ...over,
  })
  return { result, reads }
}

void test('route: an unknown or unpublished deck is a 404, before the session is read', async () => {
  const unknown = route({ deck: null })
  assert.deepEqual(await unknown.result, { kind: 'not_found' })
  assert.deepEqual(unknown.reads, [])
  assert.deepEqual(await route({ deck: { ...DECK, published: false } }).result, {
    kind: 'not_found',
  })
})

void test('route: signed out goes to the sign-in and comes back to the same address, edition and note kept', async () => {
  const { result, reads } = route({
    signedIn: () => Promise.resolve(false),
    note: 'a/b c',
  })
  const back = '/fr/d/ada/demo-deck/corriger?edition=capitales&note=a%2Fb%20c'
  assert.deepEqual(await result, {
    kind: 'redirect',
    to: `/fr/compte/connexion?retour=${encodeURIComponent(back)}`,
  })
  assert.deepEqual(reads, [])
  const noNote = await route({ signedIn: () => Promise.resolve(false), locale: 'en' }).result
  assert.deepEqual(noNote, {
    kind: 'redirect',
    to: `/en/compte/connexion?retour=${encodeURIComponent('/en/d/ada/demo-deck/corriger?edition=capitales')}`,
  })
})

void test('route: the feature off, or an unlinked deck, is the « no corrections » page; an unknown edition is a 404', async () => {
  const off = route({ featureOn: false })
  assert.deepEqual(await off.result, { kind: 'unavailable' })
  assert.deepEqual(off.reads, ['session'], 'the access is not read without the feature')
  assert.deepEqual(await route({ access: () => Promise.resolve('not_linked') }).result, {
    kind: 'unavailable',
  })
  assert.deepEqual(await route({ access: () => Promise.resolve('not_found') }).result, {
    kind: 'not_found',
  })
})

void test('route: the page carries the resolved edition (the default one when the asked one is unknown) and the note', async () => {
  // The deck reads an unknown `?edition=` as its default: the route uses what the deck resolved.
  assert.deepEqual(await route({ deck: { ...DECK, edition: 'defaut' }, note: 'abc123' }).result, {
    kind: 'page',
    edition: 'defaut',
    note: 'abc123',
  })
  assert.deepEqual(await route({ note: '' }).result, {
    kind: 'page',
    edition: 'capitales',
    note: undefined,
  })
})
