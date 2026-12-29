import './support/dom'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react/pure'
import { summarizeDeck } from '../src/modules/decks/application/author-space'
import type { DeckId } from '../src/modules/decks/domain/handle'
import type { Deck } from '../src/modules/decks/domain/model'
import { deckMessages } from '../src/modules/decks/messages'
import { AuthorDecksView } from '../src/modules/decks/ui/AuthorDecksView'
import { AuthorDeckView } from '../src/modules/decks/ui/AuthorDeckView'
import {
  SuggestionsLinkSection,
  type SuggestionsLink,
} from '../src/modules/decks/ui/SuggestionsLinkSection'

// « Corrections des apprenants » in the author space: each state of the deck's link (unlinked,
// linked, broken), what the callback said, the pick, and the section that is absent while the
// GitHub App is not configured.

afterEach(cleanup)
const t = deckMessages.fr.github

const approved: Deck = {
  id: 5,
  authorId: 1,
  deckId: 'demo-deck' as DeckId,
  status: 'approved',
  approvedAt: null,
  hiddenReason: null,
  tokenLastUsedAt: null,
}

function setup(overrides: Partial<SuggestionsLink> = {}) {
  const calls: unknown[][] = []
  const github: SuggestionsLink = {
    link: null,
    notice: null,
    pick: null,
    start: async (...args) => {
      calls.push(['start', ...args])
      return { ok: true, url: 'https://github.test/apps/engrami/installations/new?state=s1' }
    },
    unlink: async (...args) => {
      calls.push(['unlink', ...args])
      return { ok: true }
    },
    choose: async (...args) => {
      calls.push(['choose', ...args])
      return { ok: true }
    },
    navigate: (url) => {
      calls.push(['go', url])
    },
    deckPath: '/fr/compte/decks/demo-deck?github=linked',
    ...overrides,
  }
  render(<SuggestionsLinkSection locale="fr" deckId="demo-deck" github={github} />)
  return calls
}

void test('unlinked: the invitation, « Recevoir les corrections » sends the author to GitHub', async () => {
  const calls = setup()
  assert.ok(screen.getByRole('heading', { level: 2, name: t.title }))
  assert.ok(screen.getByText(t.intro))
  assert.ok(screen.getByRole('button', { name: t.alreadyInstalled }))
  assert.equal(screen.queryByRole('button', { name: t.unlink }), null)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.start }))
  })
  assert.deepEqual(calls, [
    ['start', 'demo-deck', 'install', 'fr'],
    ['go', 'https://github.test/apps/engrami/installations/new?state=s1'],
  ])
})

void test('« J’ai déjà installé l’App » runs the authorization step only', async () => {
  const calls = setup()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.alreadyInstalled }))
  })
  assert.deepEqual(calls[0], ['start', 'demo-deck', 'oauth', 'fr'])
})

void test('a refused start is told, and the author stays on the page', async () => {
  const calls = setup({ start: async () => ({ ok: false, error: 'signed_out' }) })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.start }))
  })
  assert.ok(screen.getByText(deckMessages.fr.common.signedOut))
  assert.deepEqual(calls, [])
})

void test('linked: the repository with a link to its issues, and « Ne plus recevoir les corrections »', async () => {
  const calls = setup({ link: { owner: 'ada', name: 'demo-deck', broken: null } })
  const repository = screen.getByTestId('github-repository')
  assert.equal(repository.textContent, 'ada/demo-deck')
  assert.equal(repository.getAttribute('href'), 'https://github.com/ada/demo-deck/issues')
  assert.equal(screen.queryByRole('button', { name: t.start }), null)
  assert.equal(screen.queryByRole('button', { name: t.relink }), null)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.unlink }))
  })
  assert.deepEqual(calls, [['unlink', 'demo-deck']])
})

void test('broken: the reason, « Relier à nouveau » and the way out', async () => {
  const calls = setup({ link: { owner: 'ada', name: 'demo-deck', broken: 'uninstalled' } })
  assert.ok(screen.getByText(t.broken.uninstalled))
  assert.ok(screen.getByRole('button', { name: t.unlink }))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.relink }))
  })
  assert.deepEqual(calls[0], ['start', 'demo-deck', 'install', 'fr'])
})

void test('issues disabled says so', () => {
  setup({ link: { owner: 'ada', name: 'demo-deck', broken: 'issues_disabled' } })
  assert.ok(screen.getByText(t.broken.issues_disabled))
})

void test('what the callback said is shown: success as a note, a refusal as an alert', () => {
  setup({ notice: 'linked' })
  assert.ok(screen.getByText(t.notices.linked))
  cleanup()
  setup({ notice: 'error-no_admin_repository' })
  assert.equal(screen.getByRole('alert').textContent, t.notices['error-no_admin_repository'])
})

void test('several repositories: one button each; choosing one records it and goes back to the deck', async () => {
  const calls = setup({
    notice: 'pick',
    pick: {
      state: 'tok',
      repositories: [
        {
          id: 1,
          owner: 'ada',
          name: 'capitales',
          ownerId: 1000,
          defaultBranch: 'main',
          private: false,
          installation: 9,
        },
        {
          id: 2,
          owner: 'ada',
          name: 'verbes',
          ownerId: 1000,
          defaultBranch: 'main',
          private: false,
          installation: 9,
        },
      ],
    },
  })
  assert.ok(screen.getByText(t.pickTitle))
  // No start button while choosing.
  assert.equal(screen.queryByRole('button', { name: t.start }), null)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.pick('ada/verbes') }))
  })
  assert.deepEqual(calls, [
    ['choose', 'demo-deck', 2, 'tok'],
    ['go', '/fr/compte/decks/demo-deck?github=linked'],
  ])
})

void test('a pick that expired is told, and nothing moves', async () => {
  const calls = setup({
    pick: {
      state: 'tok',
      repositories: [
        {
          id: 1,
          owner: 'ada',
          name: 'a',
          ownerId: 1000,
          defaultBranch: 'main',
          private: false,
          installation: 9,
        },
      ],
    },
    choose: async () => ({ ok: false, error: 'link_state' }),
  })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.pick('ada/a') }))
  })
  assert.ok(screen.getByText(t.pickErrors.state))
  assert.deepEqual(calls, [])
})

const view = (github?: SuggestionsLink) => (
  <AuthorDeckView
    locale="fr"
    origin="https://hub.example"
    handle="ada"
    deck={approved}
    summary={summarizeDeck(approved, [], 'fr')}
    editions={[]}
    regenerate={async () => ({ ok: true, token: 'x' })}
    revoke={async () => ({ ok: true })}
    github={github}
  />
)

void test('the deck page has the section only when the App is configured', () => {
  render(view())
  assert.equal(screen.queryByRole('heading', { name: t.title }), null)
  cleanup()
  render(
    view({
      link: null,
      notice: null,
      pick: null,
      start: async () => ({ ok: false, error: 'unexpected' }),
      unlink: async () => ({ ok: true }),
      choose: async () => ({ ok: true }),
      deckPath: '/fr/compte/decks/demo-deck',
    }),
  )
  assert.ok(screen.getByRole('heading', { level: 2, name: t.title }))
})

void test('the author list marks the decks without a link, and only when the App is configured', () => {
  const linkedDeck: Deck = { ...approved, id: 6, deckId: 'verbes' as DeckId }
  const props = {
    locale: 'fr' as const,
    handle: 'ada',
    decks: [approved, linkedDeck].map((one) => summarizeDeck(one, [], 'fr')),
    chooseHandle: async () => ({ ok: true as const }),
    createDeck: async () => ({ ok: false as const, error: 'deck_exists' as const }),
  }
  render(<AuthorDecksView {...props} linked={new Set([6])} />)
  const marks = screen.getAllByTestId('deck-no-corrections')
  assert.equal(marks.length, 1)
  assert.equal(marks[0]?.textContent, deckMessages.fr.space.noCorrections)
  // Wraps with the status instead of overflowing a 390 px screen (browser stage).
  assert.match(marks[0].className, /wrap-anywhere/)
  assert.match(marks[0].parentElement?.className ?? '', /flex-wrap/)
  cleanup()
  render(<AuthorDecksView {...props} />)
  assert.equal(screen.queryByTestId('deck-no-corrections'), null)
})
