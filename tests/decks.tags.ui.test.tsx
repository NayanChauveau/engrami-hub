import './support/dom'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { renderToString } from 'react-dom/server'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react/pure'
import type { DeckPageResult, PublicEdition } from '../src/modules/decks/application/catalogue'
import type { DeckPageTags } from '../src/modules/decks/application/tags'
import { catalogueMessages } from '../src/modules/decks/catalogue-messages'
import { deckMessages } from '../src/modules/decks/messages'
import { AuthorTagsForm } from '../src/modules/decks/ui/AuthorTagsForm'
import type { DeckTagActions } from '../src/modules/decks/ui/DeckTags'
import { DeckView } from '../src/modules/decks/ui/DeckView'
import { NewDeckForm } from '../src/modules/decks/ui/NewDeckForm'
import { TagInput, type SuggestTags } from '../src/modules/decks/ui/TagInput'

// The tags on the deck page, the tag field (deck creation, author space) and its suggestions,
// drawn from use case results; the actions are recorded, never sent.

afterEach(() => {
  cleanup()
})

type Found = Extract<DeckPageResult, { kind: 'found' }>
const NOW = new Date('2026-11-26T12:00:00Z')
const t = catalogueMessages.fr.tags

const edition: PublicEdition = {
  code: 'fr',
  name: 'Verbes irréguliers',
  description: null,
  icon: null,
  languages: ['fr'],
  license: null,
  homepage: null,
  notes: 12,
  version: 'v1',
  receivedAt: new Date('2026-11-24T12:00:00Z'),
  source: null,
  versions: [
    { version: 'v1', receivedAt: new Date('2026-11-24T12:00:00Z'), notes: 12, source: null },
  ],
  previews: 0,
}
const page: Found = {
  kind: 'found',
  id: 1,
  handle: 'alice',
  deckId: 'verbes',
  status: 'approved',
  authorDeleted: false,
  icon: null,
  followers: 3,
  editions: [edition],
  edition,
  address: (code) => `https://hub.test/d/alice/verbes/${code}/`,
  preview: (index, side) => `/preview/alice/verbes/fr/${index}/${side}`,
  scripts: [],
}
const shown: DeckPageTags['shown'] = [
  { slug: 'grammaire' as never, label: 'Grammaire', source: 'author' },
  { slug: 'jlpt-n5' as never, label: 'JLPT N5', source: 'community' },
]

/** Actions that answer `answer` and record their calls. */
function recorder(
  answer: (name: string) => { ok: true } | { ok: false; error: never } = () => ({ ok: true }),
) {
  const calls: string[] = []
  const actions: DeckTagActions = {
    propose: async (handle, deckId, input) => {
      calls.push(`propose ${handle}/${deckId} ${input.label}`)
      const result = answer('propose')
      return result.ok ? { ok: true, outcome: 'pending' } : result
    },
    withdraw: async (handle, deckId, slug) => {
      calls.push(`withdraw ${handle}/${deckId} ${slug}`)
      return answer('withdraw')
    },
    accept: async (deckId, slug) => {
      calls.push(`accept ${deckId} ${slug}`)
      return answer('accept')
    },
    reject: async (deckId, slug, block) => {
      calls.push(`reject ${deckId} ${slug}${block ? ' block' : ''}`)
      return answer('reject')
    },
    remove: async (deckId, slug, block) => {
      calls.push(`remove ${deckId} ${slug}${block ? ' block' : ''}`)
      return answer('remove')
    },
  }
  return { calls, actions }
}

const view = (
  viewer: DeckPageTags['viewer'],
  actions = recorder().actions,
  locale: 'fr' | 'en' = 'fr',
) =>
  render(
    <DeckView locale={locale} page={page} now={NOW} tags={{ tags: { shown, viewer }, actions }} />,
  )

void test('deck page: its tags lead to their pages; a signed-out visitor sees no tag form', () => {
  view({ role: 'visitor' })
  const list = screen.getByRole('list', { name: t.listLabel })
  assert.deepEqual(
    within(list)
      .getAllByRole('link')
      .map((link) => [link.textContent, link.getAttribute('href')]),
    [
      ['Grammaire', '/fr/decks/tag/grammaire'],
      ['JLPT N5', '/fr/decks/tag/jlpt-n5'],
    ],
  )
  assert.equal(screen.queryByRole('region', { name: t.title }), null)
  assert.equal(screen.queryByRole('textbox', { name: t.suggestLabel }), null)
})

void test('deck page: a signed-in reader who does not follow is asked to follow first', () => {
  view({ role: 'reader' })
  const region = screen.getByRole('region', { name: t.title })
  assert.ok(within(region).getByText(t.followFirst))
  assert.equal(within(region).queryByRole('textbox'), null)
})

void test('deck page: a follower suggests a tag, sees it pending, and withdraws one', async () => {
  const { calls, actions } = recorder()
  view(
    { role: 'follower', mine: [{ slug: 'idioms' as never, label: 'Idioms' }], room: true },
    actions,
  )
  const region = screen.getByRole('region', { name: t.title })
  const field = within(region).getByRole('textbox', { name: t.suggestLabel })
  // Checked before it leaves: nothing typed, then a word without a letter.
  fireEvent.click(within(region).getByRole('button', { name: t.suggestSubmit }))
  assert.ok(await within(region).findByText(t.errors.too_few))
  await waitFor(() => {
    assert.equal(document.activeElement, field)
  })
  fireEvent.change(field, { target: { value: '!!' } })
  fireEvent.click(within(region).getByRole('button', { name: t.suggestSubmit }))
  assert.ok(await within(region).findByText(t.errors.invalid))
  assert.deepEqual(calls, [])
  fireEvent.change(field, { target: { value: 'Conjugaison' } })
  fireEvent.click(within(region).getByRole('button', { name: t.suggestSubmit }))
  assert.equal((await within(region).findByRole('status')).textContent, t.proposedPending)
  assert.equal((field as HTMLInputElement).value, '')
  // Their own pending suggestions, each withdrawable.
  const withdraw = await waitFor(() => {
    const found = within(region).getByRole<HTMLButtonElement>('button', {
      name: t.withdrawLabel('Idioms'),
    })
    assert.equal(found.disabled, false)
    return found
  })
  fireEvent.click(withdraw)
  await waitFor(() => {
    assert.equal(within(region).getByRole('status').textContent, t.withdrawn)
  })
  assert.deepEqual(calls, ['propose alice/verbes Conjugaison', 'withdraw alice/verbes idioms'])
})

void test('deck page: a refused suggestion says why under the field (FR and EN)', async () => {
  for (const [locale, code] of [
    ['fr', 'proposal_limit'],
    ['en', 'tag_blocked'],
    ['fr', 'rate_limited'],
    ['en', 'tag_banned'],
  ] as const) {
    const { actions } = recorder(() => ({ ok: false, error: code as never }))
    view({ role: 'follower', mine: [], room: true }, actions, locale)
    const m = catalogueMessages[locale].tags
    const field = screen.getByRole('textbox', { name: m.suggestLabel })
    fireEvent.change(field, { target: { value: 'Grammar' } })
    fireEvent.click(screen.getByRole('button', { name: m.suggestSubmit }))
    assert.ok(await screen.findByText(m.errors[code]), `${locale} ${code}`)
    assert.equal(field.getAttribute('aria-invalid'), 'true')
    cleanup()
  }
})

void test('deck page: a follower who made their 3 suggestions cannot make a fourth', () => {
  view({ role: 'follower', mine: [], room: false })
  assert.ok(screen.getByText(t.full))
  assert.equal(screen.queryByRole('textbox', { name: t.suggestLabel }), null)
})

void test('deck page: the author accepts or rejects suggestions, removes or blocks a shown tag', async () => {
  const { calls, actions } = recorder()
  view(
    {
      role: 'author',
      proposals: [
        { slug: 'idioms' as never, label: 'Idioms', proposers: 2 },
        { slug: 'verbs' as never, label: 'Verbs', proposers: 1 },
      ],
    },
    actions,
  )
  const region = screen.getByRole('region', { name: t.title })
  assert.ok(within(region).getByText(/proposé par 2 personnes/))
  assert.ok(within(region).getByText(/proposé par 1 personne/))
  const click = async (name: string, said: string) => {
    // One action at a time: the next button waits for the previous answer.
    const button = await waitFor(() => {
      const found = within(region).getByRole<HTMLButtonElement>('button', { name })
      assert.equal(found.disabled, false)
      return found
    })
    fireEvent.click(button)
    await waitFor(() => {
      assert.equal(within(region).getByRole('status').textContent, said)
    })
  }
  await click(t.actionLabel(t.accept, 'Idioms'), t.accepted)
  await click(t.actionLabel(t.reject, 'Verbs'), t.rejected)
  await click(t.actionLabel(t.rejectBlock, 'Verbs'), t.rejectedBlocked)
  await click(t.actionLabel(t.remove, 'JLPT N5'), t.removed)
  await click(t.actionLabel(t.removeBlock, 'JLPT N5'), t.removedBlocked)
  assert.deepEqual(calls, [
    'accept verbes idioms',
    'reject verbes verbs',
    'reject verbes verbs block',
    'remove verbes jlpt-n5',
    'remove verbes jlpt-n5 block',
  ])
  assert.equal(
    within(region).getByRole('link', { name: t.editOwn }).getAttribute('href'),
    '/fr/compte/decks/verbes',
  )
  assert.equal(within(region).queryByRole('textbox', { name: t.suggestLabel }), null)
})

void test('deck page: the author’s action waits for the server (pending), then says what failed', async () => {
  let answer: (value: { ok: false; error: never }) => void = () => undefined
  const actions: DeckTagActions = {
    ...recorder().actions,
    remove: () =>
      new Promise((resolve) => {
        answer = resolve
      }),
  }
  view({ role: 'author', proposals: [] }, actions)
  const region = screen.getByRole('region', { name: t.title })
  assert.ok(within(region).getByText(t.noProposals))
  fireEvent.click(
    within(region).getByRole('button', { name: t.actionLabel(t.remove, 'Grammaire') }),
  )
  // Not optimistic: the tag stays listed, every button waits.
  await waitFor(() => {
    for (const button of within(region).getAllByRole('button'))
      assert.equal((button as HTMLButtonElement).disabled, true)
  })
  assert.ok(within(region).getByText('Grammaire'))
  await act(async () => {
    answer({ ok: false, error: 'invalid_tags' as never })
    await Promise.resolve()
  })
  assert.ok(await within(region).findByText(t.errors.last_author_tag))
})

void test('every tag error code has its sentence in French and in English', () => {
  const codes = Object.keys(catalogueMessages.fr.tags.errors)
  assert.deepEqual(Object.keys(catalogueMessages.en.tags.errors), codes)
  for (const code of [
    'invalid_tags',
    'missing_tags',
    'tags_full',
    'tag_banned',
    'tag_blocked',
    'proposal_limit',
    'not_following',
    'own_deck',
    'rate_limited',
    'not_found',
    'too_short',
    'too_long',
    'invalid',
    'too_few',
    'too_many',
  ])
    assert.ok(codes.includes(code), code)
})

const noSuggestions: SuggestTags = async () => []

void test('deck creation refuses 0 and 6 tags before any request, under the tag field', async () => {
  const sent: string[] = []
  render(
    <NewDeckForm
      locale="fr"
      suggest={noSuggestions}
      create={async (input) => {
        sent.push(`${input.deckId}:${input.tags.join(',')}`)
        return { ok: true, deckId: input.deckId, token: 'enk_x' }
      }}
      onCreated={() => undefined}
    />,
  )
  const space = deckMessages.fr.space
  fireEvent.change(screen.getByLabelText(space.deckIdLabel), { target: { value: 'verbs' } })
  const tags = screen.getByRole('combobox', { name: t.inputLabel })
  fireEvent.click(screen.getByRole('button', { name: space.newSubmit }))
  assert.ok(await screen.findByText(t.errors.too_few))
  // The first invalid field takes the focus.
  await waitFor(() => {
    assert.equal(document.activeElement, tags)
  })
  assert.equal(tags.getAttribute('aria-invalid'), 'true')
  fireEvent.change(tags, { target: { value: 'un, deux, trois, quatre, cinq, six' } })
  fireEvent.click(screen.getByRole('button', { name: space.newSubmit }))
  assert.ok(await screen.findByText(t.errors.too_many))
  assert.deepEqual(sent, [])
  // Back to five: sent, as typed.
  fireEvent.click(screen.getByRole('button', { name: t.removeChip('cinq') }))
  fireEvent.click(screen.getByRole('button', { name: space.newSubmit }))
  await waitFor(() => {
    assert.deepEqual(sent, ['verbs:un,deux,trois,quatre,six'])
  })
})

void test('deck creation: a refused tag comes back under its field, an id under its own', async () => {
  let answer: 'tag_banned' | 'deck_exists' = 'tag_banned'
  render(
    <NewDeckForm
      locale="en"
      suggest={noSuggestions}
      create={async () => ({ ok: false, error: answer })}
      onCreated={() => undefined}
    />,
  )
  const space = deckMessages.en.space
  const m = catalogueMessages.en.tags
  fireEvent.change(screen.getByLabelText(space.deckIdLabel), { target: { value: 'verbs' } })
  fireEvent.change(screen.getByRole('combobox', { name: m.inputLabel }), {
    target: { value: 'Casino' },
  })
  fireEvent.click(screen.getByRole('button', { name: space.newSubmit }))
  assert.ok(await screen.findByText(m.errors.tag_banned))
  answer = 'deck_exists'
  fireEvent.click(screen.getByRole('button', { name: space.newSubmit }))
  assert.ok(await screen.findByText(space.createErrors.deck_exists))
  assert.equal(screen.getByLabelText(space.deckIdLabel).getAttribute('aria-invalid'), 'true')
})

/** A TagInput whose value the test reads back. */
function tagField(suggest: SuggestTags = noSuggestions, initial: string[] = []) {
  const values: string[][] = []
  render(
    <TagInput
      locale="fr"
      id="tags"
      name="tags"
      label={t.inputLabel}
      value={initial}
      suggest={suggest}
      onChange={(next) => {
        values.push(next)
      }}
    />,
  )
  return { field: screen.getByRole('combobox', { name: t.inputLabel }), values }
}
const chips = () =>
  within(screen.getByRole('list', { name: t.chosen }))
    .getAllByRole('listitem')
    .map((item) => item.textContent)

void test('tag field: a comma or Enter makes a chip, one per slug; Backspace takes the last back', () => {
  const { field, values } = tagField(noSuggestions, ['Anatomie'])
  fireEvent.change(field, { target: { value: 'Droit, anatomie, JLPT  N5' } })
  assert.deepEqual(chips(), ['Anatomie', 'Droit'])
  // What is being typed counts, before it is a chip.
  assert.deepEqual(values.at(-1), ['Anatomie', 'Droit', 'JLPT N5'])
  fireEvent.keyDown(field, { key: 'Enter' })
  assert.deepEqual(chips(), ['Anatomie', 'Droit', 'JLPT N5'])
  assert.equal((field as HTMLInputElement).value, '')
  fireEvent.keyDown(field, { key: 'Backspace' })
  assert.deepEqual(chips(), ['Anatomie', 'Droit'])
  fireEvent.click(screen.getByRole('button', { name: t.removeChip('Anatomie') }))
  assert.deepEqual(values.at(-1), ['Droit'])
})

void test('tag field: existing tags are suggested; arrows and Enter choose one', async () => {
  const asked: string[] = []
  const { field, values } = tagField(async (prefix) => {
    asked.push(prefix)
    return [
      { slug: 'anatomie', label: 'Anatomie' },
      { slug: 'anatomie-comparee', label: 'Anatomie comparée' },
    ]
  })
  fireEvent.change(field, { target: { value: 'anat' } })
  const list = await screen.findByRole('listbox', { name: t.suggestions })
  assert.equal(field.getAttribute('aria-expanded'), 'true')
  assert.equal(field.getAttribute('aria-controls'), list.id)
  assert.deepEqual(asked, ['anat'])
  fireEvent.keyDown(field, { key: 'ArrowDown' })
  fireEvent.keyDown(field, { key: 'ArrowDown' })
  const options = within(list).getAllByRole('option')
  assert.equal(options[1]?.getAttribute('aria-selected'), 'true')
  assert.equal(field.getAttribute('aria-activedescendant'), options[1].id)
  fireEvent.keyDown(field, { key: 'Enter' })
  assert.deepEqual(chips(), ['Anatomie comparée'])
  assert.deepEqual(values.at(-1), ['Anatomie comparée'])
  assert.equal(field.getAttribute('aria-expanded'), 'false')
  // Escape closes the list and keeps what is typed.
  fireEvent.change(field, { target: { value: 'an' } })
  await screen.findByRole('option', { name: 'Anatomie' })
  fireEvent.keyDown(field, { key: 'Escape' })
  assert.equal(field.getAttribute('aria-expanded'), 'false')
  assert.equal((field as HTMLInputElement).value, 'an')
})

void test('tag field without JavaScript: a plain text field of comma-separated tags', () => {
  const html = renderToString(
    <TagInput
      locale="fr"
      id="tags"
      name="tags"
      label={t.inputLabel}
      value={['Anatomie', 'Droit']}
      onChange={() => undefined}
    />,
  )
  assert.match(html, /<input[^>]*name="tags"/)
  assert.match(html, /value="Anatomie, Droit"/)
  assert.doesNotMatch(html, /role="combobox"/)
  assert.match(html, /<label[^>]*for="tags"/)
})

void test('author space: the author’s tags are edited as a whole, a refusal under the field', async () => {
  const saved: string[] = []
  let answer: { ok: true } | { ok: false; error: 'tags_full' } = { ok: false, error: 'tags_full' }
  render(
    <AuthorTagsForm
      locale="fr"
      deckId="verbs"
      initial={['Grammaire']}
      suggest={noSuggestions}
      save={async (deckId, input) => {
        saved.push(`${deckId}:${input.tags.join(',')}`)
        return answer
      }}
    />,
  )
  const d = deckMessages.fr.deck
  assert.deepEqual(chips(), ['Grammaire'])
  const field = screen.getByRole('combobox', { name: t.inputLabel })
  fireEvent.change(field, { target: { value: 'Conjugaison,' } })
  fireEvent.click(screen.getByRole('button', { name: d.tagsSave }))
  assert.ok(await screen.findByText(t.errors.tags_full))
  answer = { ok: true }
  fireEvent.click(screen.getByRole('button', { name: d.tagsSave }))
  assert.equal((await screen.findByRole('status')).textContent, d.tagsSaved)
  // Emptied: refused before any request.
  fireEvent.click(screen.getByRole('button', { name: t.removeChip('Grammaire') }))
  fireEvent.click(screen.getByRole('button', { name: t.removeChip('Conjugaison') }))
  fireEvent.click(screen.getByRole('button', { name: d.tagsSave }))
  assert.ok(await screen.findByText(t.errors.too_few))
  assert.deepEqual(saved, ['verbs:Grammaire,Conjugaison', 'verbs:Grammaire,Conjugaison'])
})
