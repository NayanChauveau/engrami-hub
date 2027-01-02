import './support/dom'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react/pure'
import { HandleForm } from '../src/modules/decks/ui/HandleForm'
import { NewDeckDialog } from '../src/modules/decks/ui/NewDeckDialog'
import { TokenPanel } from '../src/modules/decks/ui/TokenPanel'
import { DeckEditions } from '../src/modules/decks/ui/DeckEditions'
import { deckMessages } from '../src/modules/decks/messages'
import { catalogueMessages } from '../src/modules/decks/catalogue-messages'
import type { DeckId } from '../src/modules/decks/domain/handle'
import type { Deck } from '../src/modules/decks/domain/model'
import { summarizeDeck } from '../src/modules/decks/application/author-space'
import { AuthorDecksView } from '../src/modules/decks/ui/AuthorDecksView'
import { AuthorDeckView } from '../src/modules/decks/ui/AuthorDeckView'
import { AuthorShell } from '../src/modules/decks/ui/AuthorShell'

const TOKEN = `enk_${'A'.repeat(43)}`
afterEach(() => {
  cleanup()
})

/** Records what the page would copy (jsdom has no clipboard). */
function recordClipboard() {
  const copied: string[] = []
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        copied.push(text)
      },
    },
  })
  return copied
}

void test('the handle form refuses a malformed handle in the browser, under the field', async () => {
  const t = deckMessages.fr.space
  const sent: string[] = []
  render(
    <HandleForm
      locale="fr"
      choose={async ({ handle }) => {
        sent.push(handle)
        return { ok: true }
      }}
    />,
  )
  const field = screen.getByLabelText(t.handleLabel)
  fireEvent.change(field, { target: { value: 'A!' } })
  fireEvent.click(screen.getByRole('button', { name: t.handleSubmit }))
  assert.ok(await screen.findByText(t.handleErrors.invalid_handle))
  assert.equal(field.getAttribute('aria-invalid'), 'true')
  assert.equal(document.activeElement, field, 'the refused field takes the focus')

  fireEvent.change(field, { target: { value: 'admin' } })
  fireEvent.click(screen.getByRole('button', { name: t.handleSubmit }))
  assert.ok(await screen.findByText(t.handleErrors.reserved_handle))
  assert.deepEqual(sent, [], 'nothing reaches the server')
})

void test('the handle form shows why the server refused a handle, under the field', async () => {
  const t = deckMessages.fr.space
  const sent: string[] = []
  let answer: Awaited<ReturnType<Parameters<typeof HandleForm>[0]['choose']>> = {
    ok: false,
    error: 'handle_taken',
  }
  render(
    <HandleForm
      locale="fr"
      choose={async ({ handle }) => {
        sent.push(handle)
        return answer
      }}
    />,
  )
  const field = screen.getByLabelText(t.handleLabel)
  fireEvent.change(field, { target: { value: 'alice' } })
  fireEvent.click(screen.getByRole('button', { name: t.handleSubmit }))
  assert.ok(await screen.findByText(t.handleErrors.handle_taken))
  assert.equal(field.getAttribute('aria-invalid'), 'true')
  assert.equal(document.activeElement, field)

  answer = { ok: true }
  fireEvent.change(field, { target: { value: 'alice-2' } })
  fireEvent.click(screen.getByRole('button', { name: t.handleSubmit }))
  // The busy label comes back to the submit label once the answer is in.
  await waitFor(() => {
    assert.equal(sent.length, 2)
  })
  assert.ok(await screen.findByRole('button', { name: t.handleSubmit }))
  assert.deepEqual(sent, ['alice', 'alice-2'])
  assert.equal(screen.queryByText(t.handleErrors.handle_taken), null)
  assert.equal(field.getAttribute('aria-invalid'), null)
})

void test('the handle form refuses an empty handle without a request (English)', async () => {
  const t = deckMessages.en.space
  let calls = 0
  render(
    <HandleForm
      locale="en"
      choose={async () => {
        calls++
        return { ok: true }
      }}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: t.handleSubmit }))
  assert.ok(await screen.findByText(t.handleErrors.invalid_handle))
  assert.equal(calls, 0)
})

void test('a new deck is created in a dialog that shows no token, and leads to the deck’s page', async () => {
  const t = deckMessages.fr
  const created: string[] = []
  render(
    <NewDeckDialog
      locale="fr"
      suggest={async () => []}
      create={async ({ deckId, tags }) => {
        created.push(`${deckId} ${tags.join(',')}`)
        if (deckId === 'verbs') return { ok: true, deckId }
        return { ok: false, error: deckId === 'eleventh' ? 'deck_limit' : 'deck_exists' }
      }}
    />,
  )
  assert.equal(screen.queryByRole('dialog'), null)
  fireEvent.click(screen.getByRole('button', { name: t.space.newDeck }))
  const dialog = await screen.findByRole('dialog', { name: t.space.newTitle })
  assert.ok(!dialog.textContent.includes('jeton'), 'the form promises no token')
  const field = within(dialog).getByLabelText(t.space.deckIdLabel)
  fireEvent.change(within(dialog).getByLabelText(catalogueMessages.fr.tags.inputLabel), {
    target: { value: 'Verbes' },
  })
  fireEvent.change(field, { target: { value: 'eleventh' } })
  fireEvent.click(within(dialog).getByRole('button', { name: t.space.newSubmit }))
  assert.ok(await within(dialog).findByText(t.space.createErrors.deck_limit))
  assert.match(t.space.createErrors.deck_limit, /10 decks/)
  fireEvent.change(field, { target: { value: 'kanji' } })
  fireEvent.click(within(dialog).getByRole('button', { name: t.space.newSubmit }))
  assert.ok(await within(dialog).findByText(t.space.createErrors.deck_exists))

  fireEvent.change(field, { target: { value: 'verbs' } })
  fireEvent.click(within(dialog).getByRole('button', { name: t.space.newSubmit }))
  const done = await screen.findByRole('dialog', { name: t.space.createdTitle })
  assert.ok(within(done).getByText(t.space.created('verbs')))
  assert.equal(screen.queryByLabelText(t.token.label), null)
  assert.ok(!document.body.innerHTML.includes('enk_'), 'no token anywhere')
  assert.equal(
    within(done).getByRole('link', { name: t.space.openDeck }).getAttribute('href'),
    '/fr/compte/decks/verbs',
  )
  assert.deepEqual(created, ['eleventh Verbes', 'kanji Verbes', 'verbs Verbes'])
  // Nothing to lose: Escape closes it, and it opens again on an empty form.
  fireEvent.keyDown(done, { key: 'Escape' })
  await waitFor(() => {
    assert.equal(screen.queryByRole('dialog'), null)
  })
  fireEvent.click(screen.getByRole('button', { name: t.space.newDeck }))
  const again = await screen.findByRole('dialog', { name: t.space.newTitle })
  assert.ok(within(again).getByLabelText(t.space.deckIdLabel))
})

void test('regenerating and revoking a token ask for confirmation first', async () => {
  const t = deckMessages.en.token
  const calls: string[] = []
  render(
    <TokenPanel
      locale="en"
      deckId="verbs"
      state="active"
      regenerate={async (deckId) => {
        calls.push(`regenerate ${deckId}`)
        return { ok: true, token: TOKEN }
      }}
      revoke={async (deckId) => {
        calls.push(`revoke ${deckId}`)
        return { ok: true }
      }}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: t.regenerate }))
  assert.ok(screen.getByText(t.regenerateQuestion))
  fireEvent.click(screen.getByRole('button', { name: t.cancel }))
  assert.deepEqual(calls, [], 'cancelled: nothing sent')

  fireEvent.click(screen.getByRole('button', { name: t.regenerate }))
  fireEvent.click(screen.getByRole('button', { name: t.regenerateConfirm }))
  const shown = await screen.findByLabelText(t.label)
  assert.equal((shown as HTMLInputElement).value, TOKEN)
  const dialog = screen.getByRole('dialog', { name: t.newTitle })
  assert.ok(dialog.contains(shown), 'the new token is shown in a dialog')
  fireEvent.click(within(dialog).getByRole('button', { name: t.hide }))
  await waitFor(() => {
    assert.equal(screen.queryByRole('dialog'), null)
  })
  assert.ok(!document.body.innerHTML.includes(TOKEN))

  fireEvent.click(screen.getByRole('button', { name: t.revoke }))
  assert.ok(screen.getByText(t.revokeQuestion))
  fireEvent.click(screen.getByRole('button', { name: t.revokeConfirm }))
  assert.equal((await screen.findByRole('status')).textContent, t.revoked)
  // Revoked: a token can be created again.
  assert.ok(screen.getByRole('button', { name: t.create }))
  assert.equal(screen.queryByRole('button', { name: t.revoke }), null)
  assert.deepEqual(calls, ['regenerate verbs', 'revoke verbs'])
})

void test('a failed token action says so and shows no token', async () => {
  const t = deckMessages.fr
  render(
    <TokenPanel
      locale="fr"
      deckId="verbs"
      state="active"
      regenerate={async () => ({ ok: false, error: 'unexpected' })}
      revoke={async () => ({ ok: false, error: 'signed_out' })}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: t.token.regenerate }))
  fireEvent.click(screen.getByRole('button', { name: t.token.regenerateConfirm }))
  assert.equal((await screen.findByRole('alert')).textContent, t.common.error)
  assert.equal(screen.queryByLabelText(t.token.label), null)
  fireEvent.click(screen.getByRole('button', { name: t.token.revoke }))
  fireEvent.click(screen.getByRole('button', { name: t.token.revokeConfirm }))
  await waitFor(() => {
    assert.equal(screen.getByRole('alert').textContent, t.common.signedOut)
  })
})

void test('during maintenance, an author action says so (English)', async () => {
  const t = deckMessages.en
  render(<HandleForm locale="en" choose={async () => ({ ok: false, error: 'maintenance' })} />)
  fireEvent.change(screen.getByRole('textbox', { name: t.space.handleLabel }), {
    target: { value: 'alice' },
  })
  fireEvent.click(screen.getByRole('button', { name: t.space.handleSubmit }))
  assert.equal((await screen.findByRole('alert')).textContent, t.common.maintenance)
})

void test('before the first version, the test address pattern keeps <edition> as written', () => {
  const t = deckMessages.fr.deck
  render(
    <DeckEditions
      locale="fr"
      origin="https://hub.example/"
      handle="alice"
      deckId="verbs"
      editions={[]}
    />,
  )
  assert.ok(screen.getByText(t.noEditions))
  assert.ok(screen.getByText('https://hub.example/d/alice/verbs/<edition>/'))
  assert.ok(!document.body.textContent.includes('%3C'))
})

void test('each edition shows its address and its versions, newest first', () => {
  const t = deckMessages.en.deck
  render(
    <DeckEditions
      locale="en"
      origin="https://hub.example"
      handle="alice"
      deckId="verbs"
      editions={[
        {
          code: 'en',
          versions: [
            { version: 'v2', receivedAt: new Date('2026-11-26T10:00:00Z'), notes: 12 },
            { version: 'v1', receivedAt: new Date('2026-11-25T10:00:00Z'), notes: 10 },
          ],
        },
      ]}
    />,
  )
  assert.ok(screen.getByText('https://hub.example/d/alice/verbs/en/'))
  const rows = screen.getAllByRole('row').slice(1)
  assert.deepEqual(
    rows.map((row) => row.textContent),
    ['26 Nov 2026, 11:00v212', '25 Nov 2026, 11:00v110'],
  )
  assert.ok(screen.getByRole('button', { name: t.copyAddress }))
})

const deck = (
  deckId: string,
  status: 'pending' | 'approved' | 'hidden',
  hiddenReason: string | null = null,
): Deck => ({
  id: deckId.length,
  authorId: 1,
  deckId: deckId as DeckId,
  status,
  approvedAt: null,
  hiddenReason,
  tokenLastUsedAt: null,
  hasToken: false,
})
const edition = (
  code: string,
  overrides: Partial<Parameters<typeof summarizeDeck>[1][number]> = {},
) => ({
  code,
  name: `Name ${code}`,
  description: null,
  icon: null,
  languages: [code],
  notes: 10,
  version: '2026-11-20',
  receivedAt: new Date('2026-11-20T10:00:00Z'),
  ...overrides,
})

void test('a deck of the author space is named after the edition in the reader’s language', () => {
  const summary = summarizeDeck(
    deck('geo', 'approved'),
    [
      edition('fr', {
        name: 'Géographie',
        icon: '🗺️',
        version: 'v1',
        receivedAt: new Date('2026-11-20T10:00:00Z'),
      }),
      edition('en', {
        name: 'Geography',
        icon: null,
        version: 'v2',
        receivedAt: new Date('2026-11-24T10:00:00Z'),
      }),
    ],
    'fr',
  )
  assert.equal(summary.name, 'Géographie')
  assert.equal(summary.icon, '🗺️')
  assert.deepEqual(summary.editions, ['en', 'fr'])
  // The latest version received among its editions.
  assert.equal(summary.version, 'v2')
  // Only an English edition: a French reader sees it, never an empty name.
  const english = summarizeDeck(
    deck('geo', 'approved'),
    [edition('en', { name: 'Geography' })],
    'fr',
  )
  assert.equal(english.name, 'Geography')
  // No version yet: its identifier, and nothing else.
  const empty = summarizeDeck(deck('my-deck', 'pending'), [], 'fr')
  assert.deepEqual(
    { name: empty.name, icon: empty.icon, editions: empty.editions, version: empty.version },
    { name: 'my-deck', icon: null, editions: [], version: null },
  )
})

void test('the author space lists each deck: icon, identifier, editions, last version, status', () => {
  const t = deckMessages.fr
  render(
    <AuthorDecksView
      locale="fr"
      handle="alice"
      decks={[
        summarizeDeck(
          deck('geo-fr', 'approved'),
          [edition('fr', { name: 'Géographie', icon: '🗺️', version: '2026-11-24' }), edition('en')],
          'fr',
        ),
        summarizeDeck(deck('my-deck', 'pending'), [], 'fr'),
        summarizeDeck(deck('old', 'hidden', 'Contenu en double'), [edition('fr')], 'fr'),
        summarizeDeck(deck('sent', 'pending'), [edition('fr')], 'fr'),
      ]}
      chooseHandle={async () => ({ ok: true })}
      createDeck={async () => ({ ok: false, error: 'deck_exists' })}
    />,
  )
  assert.ok(screen.getByRole('heading', { level: 1, name: t.space.title }))
  assert.ok(screen.getByText('alice'))
  const items = screen.getAllByRole('listitem')
  assert.equal(items.length, 4)
  const [geo, mine, old, sent] = items as [HTMLElement, HTMLElement, HTMLElement, HTMLElement]
  assert.equal(geo.querySelector('a')?.getAttribute('href'), '/fr/compte/decks/geo-fr')
  assert.equal(geo.querySelector('a')?.textContent, 'Géographie')
  assert.ok(geo.textContent.includes('🗺️'), 'its icon')
  assert.ok(geo.textContent.includes('geo-fr'))
  assert.ok(geo.textContent.includes('en, fr'))
  // A dated version reads as its date.
  assert.ok(geo.textContent.includes(t.space.lastVersion('24 nov. 2026')))
  assert.ok(geo.textContent.includes(t.status.approved))
  // No version: the initial of its identifier, and « Aucune version reçue ».
  assert.equal(mine.querySelector('a')?.textContent, 'my-deck')
  assert.ok(mine.textContent.includes('M'))
  assert.ok(mine.textContent.includes(t.space.noVersion))
  // Nothing received yet: waiting for a first version, not for a review.
  assert.ok(mine.textContent.includes('En attente de la première version'))
  assert.ok(!mine.textContent.includes(t.status.pending))
  // A version received: now it awaits the review.
  assert.ok(sent.textContent.includes(t.status.pending))
  // Hidden: the reason is shown with the status.
  assert.ok(old.textContent.includes(t.status.hidden))
  assert.ok(old.textContent.includes('Contenu en double'))
  // « + Nouveau deck » opens a dialog; no form stays on the page.
  assert.ok(screen.getByRole('button', { name: t.space.newDeck }))
  assert.equal(screen.queryByRole('button', { name: t.space.newSubmit }), null)
  assert.equal(screen.queryByRole('button', { name: t.space.handleSubmit }), null)
})

void test('without a handle, the author space asks for it first (English)', () => {
  const t = deckMessages.en.space
  render(
    <AuthorDecksView
      locale="en"
      handle={null}
      decks={[]}
      chooseHandle={async () => ({ ok: true })}
      createDeck={async () => ({ ok: false, error: 'no_handle' })}
    />,
  )
  assert.ok(screen.getByRole('heading', { level: 2, name: t.handleTitle }))
  assert.ok(screen.getByRole('button', { name: t.handleSubmit }))
  assert.equal(screen.queryByRole('button', { name: t.newSubmit }), null)
  assert.equal(screen.queryByRole('list'), null)
})

void test('an author with no deck yet is told so', () => {
  render(
    <AuthorDecksView
      locale="fr"
      handle="alice"
      decks={[]}
      chooseHandle={async () => ({ ok: true })}
      createDeck={async () => ({ ok: false, error: 'deck_exists' })}
    />,
  )
  assert.ok(screen.getByText(deckMessages.fr.space.noDecks))
})

void test('the author space shows the account navigation: followed, devices, author space, account, guide', () => {
  render(
    <AuthorShell locale="fr" current="decks">
      <p>contenu</p>
    </AuthorShell>,
  )
  const nav = screen.getByRole('navigation', { name: 'Pages de votre compte' })
  const links = [...nav.querySelectorAll('a')].map((a) => [
    a.textContent,
    a.getAttribute('href'),
    a.getAttribute('aria-current'),
  ])
  assert.deepEqual(links, [
    ['Decks suivis', '/fr/compte/suivis', null],
    ['Appareils connectés', '/fr/compte/appareils', null],
    ['Espace auteur', '/fr/compte/decks', 'page'],
    ['Compte', '/fr/compte', null],
    ['Guide', '/fr/guide', null],
  ])
  assert.ok(screen.getByText('contenu'))
})

const pendingDeck = deck('verbs', 'pending')
const authorDeckProps = {
  locale: 'fr' as const,
  origin: 'https://hub.example',
  handle: 'alice',
  regenerate: async () => ({ ok: true as const, token: TOKEN }),
  revoke: async () => ({ ok: true as const }),
}

void test('before any version, the deck page shows the 2-step guide, with no setting to copy', () => {
  const t = deckMessages.fr
  render(
    <AuthorDeckView
      {...authorDeckProps}
      deck={pendingDeck}
      summary={summarizeDeck(pendingDeck, [], 'fr')}
      editions={[]}
    />,
  )
  assert.ok(screen.getByRole('heading', { level: 1, name: 'verbs' }))
  assert.equal(screen.getByTestId('deck-status').textContent, 'En attente de la première version')
  assert.ok(
    screen.getByText(
      'Publiez une première version depuis votre dépôt : elle sera ensuite relue avant d’apparaître dans le catalogue.',
    ),
  )
  const guide = screen.getByRole('region', { name: t.deck.guideTitle })
  const steps = guide.querySelectorAll('ol > li')
  assert.equal(steps.length, 2)
  assert.ok(guide.textContent.includes('ENGRAMI_TOKEN'))
  assert.ok(guide.textContent.includes('Re-run all jobs'))
  // The Action publishes to the hub by default: no variable, no address to copy.
  assert.ok(!guide.textContent.includes('ENGRAMI_HUB_URL'))
  assert.equal(screen.queryByTestId('hub-url'), null)
  // No linked repository yet: no link to its Actions tab.
  assert.equal(within(guide).queryByRole('link', { name: t.deck.guideSteps.push.actions }), null)
  const full = screen.getByRole('link', { name: t.deck.guideLink })
  assert.equal(full.getAttribute('href'), '/fr/guide/publier-avec-github')
  // A new deck has no token: « Publish outside GitHub » offers to create one.
  const outside = screen.getByRole('region', { name: t.token.sectionTitle })
  assert.ok(within(outside).getByText(t.token.none))
  assert.ok(within(outside).getByRole('button', { name: t.token.create }))
  assert.equal(within(outside).queryByRole('button', { name: t.token.revoke }), null)
  assert.ok(screen.getByText(t.deck.noEditions))
})

void test('a linked deck without versions links its guide to the repository’s Actions tab', () => {
  const t = deckMessages.fr
  const refused = async () => ({ ok: false as const, error: 'unexpected' as const })
  render(
    <AuthorDeckView
      {...authorDeckProps}
      deck={pendingDeck}
      summary={summarizeDeck(pendingDeck, [], 'fr')}
      editions={[]}
      github={{
        link: {
          owner: 'octo-author',
          name: 'verbs-deck',
          broken: null,
          publishing: true,
          suggestions: false,
          publishBranch: 'main',
          publishWorkflow: 'deck.yml',
          lastVerifiedPublishAt: null,
        },
        notice: null,
        pick: null,
        start: refused,
        unlink: refused,
        updateSettings: refused,
        choose: refused,
        deckPath: '/fr/compte/decks/verbs',
      }}
    />,
  )
  const guide = screen.getByRole('region', { name: t.deck.guideTitle })
  const actions = within(guide).getByRole('link', { name: t.deck.guideSteps.push.actions })
  assert.equal(
    actions.getAttribute('href'),
    'https://github.com/octo-author/verbs-deck/actions/workflows/deck.yml',
  )
})

void test('once a version is received, the guide gives way to the versions and the CI reminder', () => {
  const t = deckMessages.en
  const hidden = { ...deck('verbs', 'hidden', 'Duplicate content'), hasToken: true }
  render(
    <AuthorDeckView
      {...authorDeckProps}
      locale="en"
      deck={hidden}
      summary={summarizeDeck(hidden, [edition('en', { name: 'English verbs', icon: '🇬🇧' })], 'en')}
      editions={[
        {
          code: 'en',
          versions: [{ version: 'v1', receivedAt: new Date('2026-11-25T10:00:00Z'), notes: 10 }],
        },
      ]}
    />,
  )
  assert.ok(screen.getByRole('heading', { level: 1, name: 'English verbs' }))
  assert.equal(screen.queryByRole('region', { name: t.deck.guideTitle }), null)
  assert.equal(screen.getByTestId('deck-status').textContent, t.status.hidden)
  assert.ok(screen.getByText(/Duplicate content/))
  assert.ok(screen.getByText('https://hub.example/d/alice/verbs/en/'))
  assert.ok(screen.getByText('ENGRAMI_TOKEN', { exact: true }))
  assert.equal(screen.queryByText('ENGRAMI_HUB_URL', { exact: false }), null)
  assert.ok(screen.getByRole('button', { name: t.token.regenerate }))
  // A hidden deck's badge is neutral: nothing to put in a README.
  assert.equal(screen.queryByRole('region', { name: t.deck.badgeTitle }), null)
})

void test('once a version is received, the README badge snippet is ready to copy, with its preview', async () => {
  const t = deckMessages.fr
  const copied = recordClipboard()
  render(
    <AuthorDeckView
      {...authorDeckProps}
      deck={pendingDeck}
      summary={summarizeDeck(pendingDeck, [], 'fr')}
      editions={[
        {
          code: 'fr',
          versions: [{ version: 'v1', receivedAt: new Date('2026-11-25T10:00:00Z'), notes: 10 }],
        },
      ]}
    />,
  )
  const region = screen.getByRole('region', { name: t.deck.badgeTitle })
  const snippet =
    '[![Follow on Engrami](https://hub.example/badge/alice/verbs.svg)](https://hub.example/fr/d/alice/verbs)'
  assert.equal(within(region).getByTestId('deck-badge-markdown').textContent, snippet)
  assert.equal(
    within(region).getByRole('img', { name: t.deck.badgePreview }).getAttribute('src'),
    '/badge/alice/verbs.svg',
  )
  fireEvent.click(within(region).getByRole('button', { name: t.deck.badgeCopy }))
  await within(region).findByText(t.token.copied)
  assert.deepEqual(copied, [snippet])
})

void test('a click beside the token dialog keeps it open: only a deliberate close drops the token', async () => {
  const t = deckMessages.en.token
  render(
    <TokenPanel
      locale="en"
      deckId="verbs"
      state="active"
      regenerate={async () => ({ ok: true, token: TOKEN })}
      revoke={async () => ({ ok: true })}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: t.regenerate }))
  fireEvent.click(screen.getByRole('button', { name: t.regenerateConfirm }))
  await screen.findByRole('dialog', { name: t.newTitle })
  // Radix dismisses on a pointer down outside the dialog (the backdrop, a tap beside it).
  fireEvent.pointerDown(document.body)
  fireEvent.click(document.body)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.ok(screen.queryByRole('dialog'), 'still open')
  assert.ok(document.body.innerHTML.includes(TOKEN), 'the token is still there')
})

void test('page titles say what the account navigation says', () => {
  assert.equal(deckMessages.fr.space.title, 'Espace auteur')
  assert.equal(deckMessages.fr.follows.listTitle, 'Decks suivis')
  assert.equal(deckMessages.en.space.title, 'Author space')
  assert.equal(deckMessages.en.follows.listTitle, 'Followed decks')
})

void test('closing the regenerated token dialog gives the focus back to « Régénérer le jeton »', async () => {
  const t = deckMessages.fr.token
  render(
    <TokenPanel
      locale="fr"
      deckId="verbs"
      state="active"
      regenerate={async () => ({ ok: true, token: TOKEN })}
      revoke={async () => ({ ok: true })}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: t.regenerate }))
  fireEvent.click(screen.getByRole('button', { name: t.regenerateConfirm }))
  const dialog = await screen.findByRole('dialog', { name: t.newTitle })
  fireEvent.click(within(dialog).getByRole('button', { name: t.hide }))
  await waitFor(() => {
    assert.equal(screen.queryByRole('dialog'), null)
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.ok(
    document.activeElement === screen.getByRole('button', { name: t.regenerate }),
    'focus back on the button',
  )
})

void test('closing the new deck dialog while the deck is being created still tells it was created', async () => {
  const t = deckMessages.fr
  let answer: (value: { ok: true; deckId: string }) => void = () => undefined
  render(
    <NewDeckDialog
      locale="fr"
      create={() =>
        new Promise((resolve) => {
          answer = resolve
        })
      }
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: t.space.newDeck }))
  const dialog = await screen.findByRole('dialog', { name: t.space.newTitle })
  fireEvent.change(within(dialog).getByLabelText(t.space.deckIdLabel), {
    target: { value: 'verbs' },
  })
  fireEvent.change(within(dialog).getByLabelText(catalogueMessages.fr.tags.inputLabel), {
    target: { value: 'Verbes' },
  })
  fireEvent.click(within(dialog).getByRole('button', { name: t.space.newSubmit }))
  // The schema checks the form before the request leaves: wait for it to be sent.
  await waitFor(() => {
    assert.ok(within(dialog).getByRole('button', { name: t.common.busy }))
  })
  fireEvent.keyDown(dialog, { key: 'Escape' })
  await waitFor(() => {
    assert.equal(screen.queryByRole('dialog'), null)
  })
  answer({ ok: true, deckId: 'verbs' })
  const done = await screen.findByRole('dialog', { name: t.space.createdTitle })
  assert.ok(within(done).getByRole('link', { name: t.space.openDeck }))
})

void test('author space: a save that changes the tags keeps « Tags enregistrés. » and the focus once the page refreshes', async () => {
  const t = deckMessages.fr
  const tags = catalogueMessages.fr.tags
  const save = async () => ({ ok: true as const })
  const view = (labels: string[]) => (
    <AuthorDeckView
      {...authorDeckProps}
      deck={pendingDeck}
      summary={summarizeDeck(pendingDeck, [], 'fr')}
      editions={[]}
      tags={{ labels, save }}
    />
  )
  const { rerender } = render(view(['Grammaire']))
  const field = screen.getByRole('combobox', { name: tags.inputLabel })
  fireEvent.change(field, { target: { value: 'Conjugaison,' } })
  const button = screen.getByRole('button', { name: t.deck.tagsSave })
  button.focus()
  fireEvent.click(button)
  const region = screen.getByRole('region', { name: t.deck.tagsTitle })
  await waitFor(() => {
    assert.equal(within(region).getByRole('status').textContent, t.deck.tagsSaved)
  })
  // The action's refresh brings the saved tags back as new props.
  rerender(view(['Grammaire', 'Conjugaison']))
  assert.equal(within(region).getByRole('status').textContent, t.deck.tagsSaved)
  assert.equal(document.activeElement, screen.getByRole('button', { name: t.deck.tagsSave }))
  assert.deepEqual(
    within(screen.getByRole('list', { name: tags.chosen }))
      .getAllByRole('listitem')
      .map((item) => item.textContent),
    ['Grammaire', 'Conjugaison'],
  )
})

void test('« Publish outside GitHub » without a token: « Create a token » shows it once, with no confirmation', async () => {
  const t = deckMessages.en.token
  const calls: string[] = []
  render(
    <TokenPanel
      locale="en"
      deckId="verbs"
      state="none"
      regenerate={async (deckId) => {
        calls.push(`create ${deckId}`)
        return { ok: true, token: TOKEN }
      }}
      revoke={async () => ({ ok: true })}
    />,
  )
  assert.ok(screen.getByText(t.none))
  assert.equal(screen.queryByRole('button', { name: t.regenerate }), null)
  assert.equal(screen.queryByRole('button', { name: t.revoke }), null)
  fireEvent.click(screen.getByRole('button', { name: t.create }))
  const dialog = await screen.findByRole('dialog', { name: t.newTitle })
  assert.equal(within(dialog).getByLabelText<HTMLInputElement>(t.label).value, TOKEN)
  assert.deepEqual(calls, ['create verbs'])
  fireEvent.click(within(dialog).getByRole('button', { name: t.hide }))
  await waitFor(() => {
    assert.equal(screen.queryByRole('dialog'), null)
  })
  assert.ok(!document.body.innerHTML.includes(TOKEN), 'shown once')
  // Now active: regenerate and revoke, no second « Create a token ».
  assert.ok(screen.getByRole('button', { name: t.regenerate }))
  assert.ok(screen.getByRole('button', { name: t.revoke }))
  assert.equal(screen.queryByRole('button', { name: t.create }), null)
})

void test('a revoked token says so and offers « Create a token »; an active one shows its last use', () => {
  const t = deckMessages.fr.token
  const props = {
    locale: 'fr' as const,
    deckId: 'verbs',
    regenerate: async () => ({ ok: true as const, token: TOKEN }),
    revoke: async () => ({ ok: true as const }),
  }
  render(<TokenPanel {...props} state="revoked" />)
  assert.ok(screen.getByText(t.revokedState))
  assert.ok(screen.getByRole('button', { name: t.create }))
  assert.equal(screen.queryByRole('button', { name: t.revoke }), null)
  cleanup()
  render(<TokenPanel {...props} state="active" lastUsed="Dernière utilisation du jeton : hier." />)
  assert.ok(screen.getByText('Dernière utilisation du jeton : hier.'))
  assert.equal(screen.queryByRole('button', { name: t.create }), null)
})

void test('the hint to revoke shows only with an active token on a deck that published verified', () => {
  const t = deckMessages.en.token
  const props = {
    locale: 'en' as const,
    deckId: 'verbs',
    regenerate: async () => ({ ok: true as const, token: TOKEN }),
    revoke: async () => ({ ok: true as const }),
  }
  render(<TokenPanel {...props} state="active" verifiedPublish />)
  assert.ok(screen.getByText(t.verifiedHint))
  assert.match(t.verifiedHint, /ENGRAMI_TOKEN/)
  cleanup()
  render(<TokenPanel {...props} state="active" />)
  assert.equal(screen.queryByText(t.verifiedHint), null)
  cleanup()
  render(<TokenPanel {...props} state="revoked" verifiedPublish />)
  assert.equal(screen.queryByText(t.verifiedHint), null)
  cleanup()
  render(<TokenPanel {...props} state="none" verifiedPublish />)
  assert.equal(screen.queryByText(t.verifiedHint), null)
})
