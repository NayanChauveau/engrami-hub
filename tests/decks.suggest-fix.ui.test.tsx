import './support/dom'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react/pure'
import { catalogueMessages } from '../src/modules/decks/catalogue-messages'
import { SEARCH_DEBOUNCE_MS } from '../src/modules/decks/ui/NoteSearch'
import type { SearchNotesResult, SendSuggestionResult } from '../src/modules/decks/ui/results'
import { SuggestFixView, type SuggestFixState } from '../src/modules/decks/ui/SuggestFixView'
import type { SuggestionFormInput } from '../src/modules/decks/ui/suggest-fix-forms'

// « Suggérer une correction »: the search, the note's preview and fields, the form's checks, its
// refusals (every typed value kept) and the thanks. The server page (sign-in, the not-found cases)
// and the actions are covered by the integration suites.

afterEach(cleanup)
const t = catalogueMessages.fr.suggestFix

const NOTE: Extract<SuggestFixState, { kind: 'note' }> = {
  kind: 'note',
  guid: 'abc123',
  notetype: 'Basique',
  fields: [
    { name: 'Front', kind: 'plain', text: 'Capitale de la France' },
    { name: 'Back', kind: 'formatted', text: 'Paris' },
    { name: 'Extra', kind: 'rich' },
  ],
  preview: {
    front: '/preview/ada/demo-deck/capitales/note/abc123/front?locale=fr',
    back: '/preview/ada/demo-deck/capitales/note/abc123/back?locale=fr',
  },
}

interface Calls {
  searches: [string, string][]
  sends: [SuggestionFormInput, string][]
}

function mount(
  state: SuggestFixState,
  answers: {
    hits?: { guid: string; question: string; answer: string }[] | Error
    sent?: SendSuggestionResult | Error
  } = {},
) {
  const calls: Calls = { searches: [], sends: [] }
  render(
    <SuggestFixView
      locale="fr"
      handle="ada"
      deckId="demo-deck"
      deckName="Capitales"
      edition="capitales"
      deckHref="/fr/d/ada/demo-deck?edition=capitales"
      state={state}
      search={async (_deck, edition, query): Promise<SearchNotesResult> => {
        calls.searches.push([edition, query])
        if (answers.hits instanceof Error) throw answers.hits
        return { ok: true, hits: answers.hits ?? [] }
      }}
      send={async (_deck, input, locale): Promise<SendSuggestionResult> => {
        calls.sends.push([input, locale])
        if (answers.sent instanceof Error) throw answers.sent
        return answers.sent ?? { ok: true, issueUrl: 'https://github.com/ada/capitales/issues/3' }
      }}
    />,
  )
  return calls
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const typeSearch = async (value: string, wait = SEARCH_DEBOUNCE_MS + 80) => {
  fireEvent.change(screen.getByLabelText(t.search), { target: { value } })
  await act(async () => {
    await sleep(wait)
  })
}
const pickField = (name: string) => {
  fireEvent.change(screen.getByLabelText(t.field), { target: { value: name } })
}
const submit = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.submit }))
  })
}

void test('the search waits for the pause, asks the edition, and lists the labelled notes as links', async () => {
  const calls = mount(
    { kind: 'search', unknownNote: false },
    {
      hits: [
        { guid: 'a/1', question: 'Capitale de la France', answer: 'Paris' },
        { guid: 'b2', question: '', answer: '' },
      ],
    },
  )
  await typeSearch('capi', 50)
  assert.equal(calls.searches.length, 0, 'nothing leaves before the pause')
  await act(async () => {
    await sleep(SEARCH_DEBOUNCE_MS + 50)
  })
  assert.deepEqual(calls.searches, [['capitales', 'capi']])
  const list = screen.getByRole('list', { name: t.resultsList })
  const [first, second] = within(list).getAllByRole('link')
  assert.ok(first && second)
  // The question, then in small the answer; never the guid.
  assert.equal(first.textContent, 'Capitale de la FranceParis')
  assert.ok(within(first).getByText('Paris').className.includes('text-xs'))
  assert.equal(
    first.getAttribute('href'),
    '/fr/d/ada/demo-deck/corriger?edition=capitales&note=a%2F1',
  )
  assert.equal(second.textContent, t.emptyLabel)
  assert.ok(screen.getByText(t.results(2)))
})

void test('keystrokes in a burst make one search; an empty query shows nothing', async () => {
  const calls = mount(
    { kind: 'search', unknownNote: false },
    { hits: [{ guid: 'a', question: 'Paris', answer: '' }] },
  )
  const box = screen.getByLabelText(t.search)
  for (const value of ['p', 'pa', 'par']) fireEvent.change(box, { target: { value } })
  await act(async () => {
    await sleep(SEARCH_DEBOUNCE_MS + 80)
  })
  assert.deepEqual(calls.searches, [['capitales', 'par']])
  assert.equal(screen.getAllByRole('link', { name: 'Paris' }).length, 1)
  await typeSearch('   ')
  assert.equal(calls.searches.length, 1)
  assert.equal(screen.queryByRole('list', { name: t.resultsList }), null)
})

void test('a search with no match says so; a failed one says to reload', async () => {
  mount({ kind: 'search', unknownNote: false }, { hits: [] })
  await typeSearch('zzz')
  assert.ok(screen.getByText(t.noResults))
  cleanup()
  mount({ kind: 'search', unknownNote: false }, { hits: new Error('boom') })
  await typeSearch('zzz')
  assert.ok(screen.getByText(t.searchFailed))
})

void test('an unknown note falls back to the search with a notice', () => {
  mount({ kind: 'search', unknownNote: true })
  assert.ok(screen.getByText(t.unknownNote))
  assert.ok(screen.getByLabelText(t.search))
  cleanup()
  mount({ kind: 'search', unknownNote: false })
  assert.equal(screen.queryByText(t.unknownNote), null)
})

void test('a deck without a working link says it takes no corrections', () => {
  mount({ kind: 'unavailable' })
  assert.ok(screen.getByRole('heading', { name: t.unavailableTitle }))
  assert.equal(screen.queryByLabelText(t.search), null)
  assert.equal(
    screen.getByRole('link', { name: new RegExp(t.backToDeck('Capitales')) }).getAttribute('href'),
    '/fr/d/ada/demo-deck?edition=capitales',
  )
})

void test('the picked note shows its preview in sandboxed frames and its fields', () => {
  mount(NOTE)
  const frames = document.querySelectorAll('iframe')
  assert.equal(frames.length, 2)
  assert.deepEqual(
    [...frames].map((frame) => frame.getAttribute('src')),
    [NOTE.preview.front, NOTE.preview.back],
  )
  for (const frame of frames) {
    assert.equal(frame.getAttribute('sandbox'), 'allow-scripts')
    assert.equal(frame.getAttribute('referrerpolicy'), 'no-referrer')
  }
  const select = screen.getByLabelText(t.field)
  const options = within(select)
    .getAllByRole('option')
    .map((option) => option.textContent)
  assert.deepEqual(options, [t.fieldPlaceholder, 'Front', 'Back', `Extra (${t.fieldRich})`])
  assert.equal(screen.queryByLabelText(t.text), null, 'no box before a field is picked')
  assert.equal(
    screen.getByRole('link', { name: t.changeNote }).getAttribute('href'),
    '/fr/d/ada/demo-deck/corriger?edition=capitales',
  )
})

void test('a plain field opens its visible text; a rich one asks to describe the fix', () => {
  mount(NOTE)
  pickField('Front')
  assert.equal(screen.getByLabelText<HTMLTextAreaElement>(t.text).value, 'Capitale de la France')
  assert.equal(screen.queryByLabelText(t.described), null)
  pickField('Extra')
  assert.equal(screen.queryByLabelText(t.text), null)
  assert.ok(screen.getByLabelText(t.described))
  assert.ok(screen.getByText(t.described))
})

void test('nothing is sent for an unchanged or empty text', async () => {
  const calls = mount(NOTE)
  pickField('Front')
  await submit()
  assert.equal(calls.sends.length, 0)
  assert.ok(screen.getByText(t.errors.unchanged))
  assert.equal(document.activeElement, screen.getByLabelText(t.text))
  fireEvent.change(screen.getByLabelText(t.text), { target: { value: '  ' } })
  await submit()
  assert.ok(screen.getByText(t.errors.empty))
  assert.equal(calls.sends.length, 0)
})

void test('the suggestion leaves with the edited text, the reason and the name, then thanks', async () => {
  const calls = mount(NOTE)
  pickField('Front')
  fireEvent.change(screen.getByLabelText(t.text), { target: { value: 'Capitale de la Grèce' } })
  fireEvent.change(screen.getByLabelText(t.why), { target: { value: 'Faute' } })
  fireEvent.change(screen.getByLabelText(t.name), { target: { value: 'Alex' } })
  await submit()
  assert.deepEqual(calls.sends, [
    [
      {
        edition: 'capitales',
        guid: 'abc123',
        field: 'Front',
        text: 'Capitale de la Grèce',
        why: 'Faute',
        name: 'Alex',
      },
      'fr',
    ],
  ])
  const status = screen.getByRole('status')
  assert.equal(status.textContent, t.thanks)
  assert.equal(document.activeElement, status)
  assert.equal(
    screen.getByRole('link', { name: new RegExp(t.issueLink) }).getAttribute('href'),
    'https://github.com/ada/capitales/issues/3',
  )
  assert.ok(screen.getByRole('link', { name: t.anotherNote }))
  assert.equal(screen.queryByLabelText(t.field), null)
})

void test('a rich field sends its description, not a text', async () => {
  const calls = mount(NOTE, { sent: { ok: true, issueUrl: null } })
  pickField('Extra')
  fireEvent.change(screen.getByLabelText(t.described), { target: { value: 'Mettre 1789' } })
  await submit()
  const [sent] = calls.sends
  assert.ok(sent)
  assert.equal(sent[0].described, 'Mettre 1789')
  assert.equal(sent[0].text, undefined)
  assert.equal(screen.getByRole('status').textContent, t.thanks)
  assert.equal(
    screen.queryByRole('link', { name: new RegExp(t.issueLink) }),
    null,
    'no issue address, no link',
  )
})

void test('a refusal keeps every typed value and shows its message', async () => {
  mount(NOTE, { sent: { ok: false, error: 'rate_limited' } })
  pickField('Front')
  fireEvent.change(screen.getByLabelText(t.text), { target: { value: 'Capitale de la Grèce' } })
  fireEvent.change(screen.getByLabelText(t.why), { target: { value: 'Faute' } })
  fireEvent.change(screen.getByLabelText(t.name), { target: { value: 'Alex' } })
  await submit()
  assert.ok(screen.getByText(t.errors.rate_limited))
  assert.equal(screen.getByLabelText<HTMLTextAreaElement>(t.text).value, 'Capitale de la Grèce')
  assert.equal(screen.getByLabelText<HTMLTextAreaElement>(t.why).value, 'Faute')
  assert.equal(screen.getByLabelText<HTMLInputElement>(t.name).value, 'Alex')
  assert.equal(screen.getByLabelText<HTMLSelectElement>(t.field).value, 'Front')
})

void test('every refusal code has its sentence, in both languages', () => {
  const codes = [
    'invalid',
    'unknown_media',
    'empty',
    'unchanged',
    'too_long',
    'not_found',
    'not_linked',
    'blocked',
    'rate_limited',
    'note_changed',
    'unavailable',
    'signed_out',
    'maintenance',
    'other',
  ]
  for (const messages of [catalogueMessages.fr.suggestFix, catalogueMessages.en.suggestFix]) {
    for (const code of codes) assert.ok(Reflect.get(messages.errors, code), code)
  }
})

void test('a refusal about the text lands under its box; a failed send says to reload', async () => {
  mount(NOTE, { sent: { ok: false, error: 'unknown_media' } })
  pickField('Front')
  fireEvent.change(screen.getByLabelText(t.text), { target: { value: 'Autre [image: x.png]' } })
  await submit()
  const box = screen.getByLabelText(t.text)
  const error = screen.getByText(t.errors.unknown_media)
  assert.ok(box.getAttribute('aria-describedby')?.includes(error.id))
  cleanup()
  mount(NOTE, { sent: new Error('boom') })
  pickField('Front')
  fireEvent.change(screen.getByLabelText(t.text), { target: { value: 'Autre' } })
  await submit()
  assert.ok(screen.getByText(t.errors.other))
})

void test('the controls are 44 px tall', () => {
  mount(NOTE)
  pickField('Front')
  assert.match(screen.getByLabelText(t.field).className, /\bh-11\b/)
  assert.match(screen.getByLabelText(t.name).className, /\bh-11\b/)
  assert.match(screen.getByRole('button', { name: t.submit }).className, /\bh-11\b/)
  for (const link of [
    screen.getByRole('link', { name: t.changeNote }),
    screen.getByRole('link', { name: new RegExp(t.backToDeck('Capitales')) }),
  ]) {
    assert.match(link.className, /\bmin-h-11\b/)
  }
  cleanup()
  mount({ kind: 'search', unknownNote: false })
  assert.match(screen.getByLabelText(t.search).className, /\bh-11\b/)
})

void test('the text typed for a field comes back when the learner returns to it; the one sent is the selected field', async () => {
  const calls = mount(NOTE)
  pickField('Front')
  fireEvent.change(screen.getByLabelText(t.text), { target: { value: 'Capitale de la Grèce' } })
  pickField('Extra')
  fireEvent.change(screen.getByLabelText(t.described), { target: { value: 'Mettre 1789' } })
  pickField('Back')
  assert.equal(screen.getByLabelText<HTMLTextAreaElement>(t.text).value, 'Paris')
  pickField('Front')
  assert.equal(screen.getByLabelText<HTMLTextAreaElement>(t.text).value, 'Capitale de la Grèce')
  pickField('Extra')
  assert.equal(screen.getByLabelText<HTMLTextAreaElement>(t.described).value, 'Mettre 1789')
  pickField('Front')
  await submit()
  const [sent] = calls.sends
  assert.ok(sent)
  assert.equal(sent[0].field, 'Front')
  assert.equal(sent[0].text, 'Capitale de la Grèce')
  assert.equal(sent[0].described, undefined)
})
