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
import { formatDate } from '../src/modules/decks/ui/format'
import {
  publishJobSnippet,
  RepositorySection,
  type GithubLinkView,
  type RepositoryLink,
} from '../src/modules/decks/ui/RepositorySection'

// « GitHub repository » in the author space: each state of the deck's link (unlinked, linked,
// broken), publishing from GitHub and its branch and workflow file, suggestions, unlinking with its
// confirmation, what the callback said, the pick, and the section that is absent while the GitHub
// App is not configured.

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
  hasToken: false,
}

/** A link as a new one starts: publishing on, suggestions off, no verified publish yet. */
const linked = (overrides: Partial<GithubLinkView> = {}): GithubLinkView => ({
  owner: 'octo-author',
  name: 'verbs-deck',
  broken: null,
  publishing: true,
  suggestions: false,
  publishBranch: 'main',
  publishWorkflow: 'deck.yml',
  lastVerifiedPublishAt: null,
  ...overrides,
})

function setup(overrides: Partial<RepositoryLink> = {}) {
  const calls: unknown[][] = []
  const github: RepositoryLink = {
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
    updateSettings: async (...args) => {
      calls.push(['settings', ...args])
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
  render(<RepositorySection locale="fr" deckId="demo-deck" github={github} />)
  return calls
}

void test('unlinked: the invitation, « Relier le dépôt GitHub » sends the author to GitHub', async () => {
  const calls = setup()
  assert.ok(screen.getByRole('heading', { level: 2, name: t.title }))
  assert.ok(screen.getByText(t.intro))
  assert.ok(screen.getByRole('button', { name: t.alreadyInstalled }))
  assert.equal(screen.queryByRole('button', { name: t.unlink }), null)
  assert.equal(screen.queryByRole('switch', { name: t.publishing }), null)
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

void test('linked: the repository, publishing on with its branch and workflow, the snippet until a verified publish, suggestions off', () => {
  setup({ link: linked() })
  const repository = screen.getByTestId('github-repository')
  assert.equal(repository.textContent, 'octo-author/verbs-deck')
  assert.equal(repository.getAttribute('href'), 'https://github.com/octo-author/verbs-deck')
  assert.equal(screen.queryByRole('button', { name: t.start }), null)
  assert.equal(screen.queryByRole('button', { name: t.relink }), null)
  const publishing = screen.getByRole<HTMLInputElement>('switch', { name: t.publishing })
  assert.equal(publishing.checked, true)
  assert.equal(screen.getByLabelText<HTMLInputElement>(t.branch).value, 'main')
  assert.equal(screen.getByLabelText<HTMLInputElement>(t.workflow).value, 'deck.yml')
  const pending = screen.getByTestId('github-no-verified-publish')
  assert.ok(pending.textContent.includes(t.noVerifiedBefore))
  assert.ok(pending.textContent.includes('id-token: write'))
  const snippet = screen.getByTestId('github-publish-snippet').textContent
  assert.match(snippet, /publish:/)
  assert.match(snippet, /id-token: write/)
  assert.match(snippet, /NayanChauveau\/engrami\/action@v0/)
  // The template's `if:`: a pasted job never runs on pull requests, only on pushes to the branch.
  assert.ok(
    snippet.includes("    if: github.event_name == 'push' && github.ref == 'refs/heads/main'\n"),
    snippet,
  )
  // The Action's default hub: no variable, no hub-url input.
  assert.doesNotMatch(snippet, /ENGRAMI_TOKEN|secrets\.|vars\.|hub-url/)
  const suggestions = screen.getByRole<HTMLInputElement>('checkbox', { name: t.suggestions })
  assert.equal(suggestions.checked, false)
  assert.ok(screen.getByRole('button', { name: t.unlink }))
})

void test('the snippet publishes from the link’s publish branch, as the copy button copies it', () => {
  setup({ link: linked({ publishBranch: 'release/v2' }) })
  const snippet = screen.getByTestId('github-publish-snippet').textContent
  assert.equal(snippet, publishJobSnippet('release/v2'))
  assert.match(snippet, /github\.ref == 'refs\/heads\/release\/v2'/)
  assert.doesNotMatch(snippet, /refs\/heads\/main/)
})

void test('a verified publish replaces the snippet with its date', () => {
  setup({ link: linked({ lastVerifiedPublishAt: new Date('2026-12-28T09:30:00Z') }) })
  assert.equal(screen.queryByTestId('github-publish-snippet'), null)
  const at = new Date('2026-12-28T09:30:00Z')
  assert.ok(screen.getByText(t.lastVerified(formatDate('fr', at))))
})

void test('publishing off: the switch is off, and neither branch nor workflow is asked', () => {
  setup({ link: linked({ publishing: false, suggestions: true }) })
  assert.equal(screen.getByRole<HTMLInputElement>('switch', { name: t.publishing }).checked, false)
  assert.equal(screen.queryByLabelText(t.branch), null)
  assert.equal(screen.queryByTestId('github-publish-snippet'), null)
  assert.equal(
    screen.getByRole<HTMLInputElement>('checkbox', { name: t.suggestions }).checked,
    true,
  )
})

void test('the switch and the checkbox each send their one setting', async () => {
  const calls = setup({ link: linked() })
  await act(async () => {
    fireEvent.click(screen.getByRole('switch', { name: t.publishing }))
  })
  assert.equal(screen.getByRole<HTMLInputElement>('switch', { name: t.publishing }).checked, false)
  assert.equal(screen.queryByLabelText(t.branch), null)
  await act(async () => {
    fireEvent.click(screen.getByRole('checkbox', { name: t.suggestions }))
  })
  assert.equal(
    screen.getByRole<HTMLInputElement>('checkbox', { name: t.suggestions }).checked,
    true,
  )
  assert.deepEqual(calls, [
    ['settings', 'demo-deck', { publishing: false }],
    ['settings', 'demo-deck', { suggestions: true }],
  ])
})

void test('a refused toggle is told, and the switch stays as it was', async () => {
  setup({ link: linked(), updateSettings: async () => ({ ok: false, error: 'signed_out' }) })
  await act(async () => {
    fireEvent.click(screen.getByRole('switch', { name: t.publishing }))
  })
  assert.ok(screen.getByText(deckMessages.fr.common.signedOut))
  assert.equal(screen.getByRole<HTMLInputElement>('switch', { name: t.publishing }).checked, true)
})

void test('branch and workflow are saved together; the server’s refusal of « deck » shows under the field', async () => {
  const calls: unknown[][] = []
  setup({
    link: linked(),
    updateSettings: async (...args) => {
      calls.push(args)
      return args[1].publishWorkflow === 'deck'
        ? { ok: false, error: 'invalid_workflow' }
        : { ok: true }
    },
  })
  const workflow = screen.getByLabelText(t.workflow)
  fireEvent.change(workflow, { target: { value: 'deck' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.save }))
  })
  assert.deepEqual(calls, [['demo-deck', { publishBranch: 'main', publishWorkflow: 'deck' }]])
  assert.ok(screen.getByText(t.settingsErrors.invalid_workflow))
  assert.equal(workflow.getAttribute('aria-invalid'), 'true')
  fireEvent.change(screen.getByLabelText(t.branch), { target: { value: 'release' } })
  fireEvent.change(workflow, { target: { value: 'publish.yml' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.save }))
  })
  assert.deepEqual(calls[1], [
    'demo-deck',
    { publishBranch: 'release', publishWorkflow: 'publish.yml' },
  ])
  assert.equal(screen.queryByText(t.settingsErrors.invalid_workflow), null)
  assert.ok(screen.getByText(t.saved))
})

void test('a refused branch shows under the branch field', async () => {
  setup({ link: linked(), updateSettings: async () => ({ ok: false, error: 'invalid_branch' }) })
  fireEvent.change(screen.getByLabelText(t.branch), { target: { value: 'refs/heads/main' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.save }))
  })
  assert.ok(screen.getByText(t.settingsErrors.invalid_branch))
  assert.equal(screen.getByLabelText(t.branch).getAttribute('aria-invalid'), 'true')
})

void test('« Délier » asks first, saying publishing from GitHub stops; cancelled, nothing is sent', async () => {
  const calls = setup({ link: linked() })
  fireEvent.click(screen.getByRole('button', { name: t.unlink }))
  const question = screen.getByText(t.unlinkQuestion)
  assert.equal(document.activeElement, question)
  assert.equal(
    deckMessages.en.github.unlinkQuestion,
    'Unlink the repository? Publishing from GitHub stops at once, and learners can no longer send suggestions.',
  )
  fireEvent.click(screen.getByRole('button', { name: t.cancel }))
  assert.deepEqual(calls, [])
  fireEvent.click(screen.getByRole('button', { name: t.unlink }))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.unlinkConfirm }))
  })
  assert.deepEqual(calls, [['unlink', 'demo-deck']])
  assert.ok(screen.getByText(t.unlinked))
})

void test('broken: the reason, « Relier à nouveau » and the way out', async () => {
  const calls = setup({ link: linked({ broken: 'uninstalled' }) })
  assert.ok(screen.getByText(t.broken.uninstalled))
  assert.ok(screen.getByRole('button', { name: t.unlink }))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.relink }))
  })
  assert.deepEqual(calls[0], ['start', 'demo-deck', 'install', 'fr'])
})

void test('issues disabled says so', () => {
  setup({ link: linked({ broken: 'issues_disabled' }) })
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

const view = (github?: RepositoryLink) => (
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
      updateSettings: async () => ({ ok: true }),
      choose: async () => ({ ok: true }),
      deckPath: '/fr/compte/decks/demo-deck',
    }),
  )
  assert.ok(screen.getByRole('heading', { level: 2, name: t.title }))
})

void test('the author list marks the decks whose latest version is unverified, and only when the App is configured', () => {
  const verifiedDeck: Deck = { ...approved, id: 6, deckId: 'verbes' as DeckId }
  const fresh: Deck = { ...approved, id: 7, deckId: 'fresh' as DeckId }
  const summaries = [
    { ...summarizeDeck(approved, [], 'fr'), version: 'v1', unverified: true },
    { ...summarizeDeck(verifiedDeck, [], 'fr'), version: 'v1', unverified: false },
    // No version yet: nothing to verify, no mark.
    summarizeDeck(fresh, [], 'fr'),
  ]
  const props = {
    locale: 'fr' as const,
    handle: 'ada',
    decks: summaries,
    chooseHandle: async () => ({ ok: true as const }),
    createDeck: async () => ({ ok: false as const, error: 'deck_exists' as const }),
  }
  render(<AuthorDecksView {...props} verification />)
  const marks = screen.getAllByTestId('deck-unverified')
  assert.equal(marks.length, 1)
  assert.equal(marks[0]?.textContent, deckMessages.fr.space.unverified)
  assert.ok(marks[0].closest('li')?.textContent.includes('demo-deck'))
  // Wraps with the status instead of overflowing a 390 px screen (browser stage).
  assert.match(marks[0].className, /wrap-anywhere/)
  assert.match(marks[0].parentElement?.className ?? '', /flex-wrap/)
  cleanup()
  render(<AuthorDecksView {...props} />)
  assert.equal(screen.queryByTestId('deck-unverified'), null)
})
