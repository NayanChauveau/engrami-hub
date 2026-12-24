import './support/dom'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react/pure'
import type { RatingsPage, RatingView } from '../src/modules/decks/application/ratings'
import { catalogueMessages } from '../src/modules/decks/catalogue-messages'
import {
  RatingsSection,
  type RatingActions,
  type RatingsProps,
} from '../src/modules/decks/ui/RatingsSection'
import type { RatingResult } from '../src/modules/decks/ui/results'
import { DeckView } from '../src/modules/decks/ui/DeckView'
import type { DeckPageResult } from '../src/modules/decks/application/catalogue'

// The « Avis » section's markup, from a RatingsPage and fake actions that record their calls.

afterEach(cleanup)
const t = catalogueMessages.fr.ratings

const view = (over: Partial<RatingView> = {}): RatingView => ({
  id: 7,
  handle: 'bob',
  deleted: false,
  stars: 4,
  body: 'Très utile',
  createdAt: new Date('2026-12-01T10:00:00Z'),
  hidden: false,
  answer: null,
  canAnswer: false,
  canReport: false,
  reported: false,
  ...over,
})
const page = (over: Partial<RatingsPage> = {}): RatingsPage => ({
  subject: 1,
  summary: { average: 4.25, count: 12 },
  permission: 'ok',
  own: null,
  items: [],
  page: 1,
  pageCount: 1,
  ...over,
})

interface Calls {
  save: unknown[][]
  remove: unknown[][]
  answer: unknown[][]
  removeAnswer: unknown[][]
  report: unknown[][]
}
function fake(result: RatingResult = { ok: true }): { calls: Calls; actions: RatingActions } {
  const calls: Calls = { save: [], remove: [], answer: [], removeAnswer: [], report: [] }
  const record =
    (name: keyof Calls) =>
    (...args: unknown[]) => {
      calls[name].push(args)
      return Promise.resolve(result)
    }
  return {
    calls,
    actions: {
      save: record('save'),
      remove: record('remove'),
      answer: record('answer'),
      removeAnswer: record('removeAnswer'),
      report: record('report'),
    },
  }
}
const props = (over: Partial<RatingsProps> = {}, actions = fake().actions): RatingsProps => ({
  page: page(),
  signInHref: '/fr/connexion?next=/fr/d/alice/verbes',
  pageHref: '/fr/d/alice/verbes?edition=fr',
  actions,
  chooseHandle: () => Promise.resolve({ ok: true }),
  ...over,
})
const section = (over: Partial<RatingsProps> = {}, actions?: RatingActions) =>
  render(<RatingsSection locale="fr" deckHandle="alice" {...props(over, actions)} />)

void test('ratings section: summary « 4,3 sur 5 · 12 avis », or « Pas encore d’avis. »', () => {
  const { rerender } = section()
  assert.ok(screen.getByRole('heading', { level: 2, name: 'Avis' }))
  assert.ok(screen.getByText('4,3 sur 5 · 12 avis'))
  rerender(
    <RatingsSection
      locale="fr"
      deckHandle="alice"
      {...props({ page: page({ summary: { average: 0, count: 0 } }) })}
    />,
  )
  assert.ok(screen.getByText('Pas encore d’avis.'))
})

void test('ratings section: text stays text, line breaks kept', () => {
  section({ page: page({ items: [view({ body: '<b>gras</b>\nligne 2' })] }) })
  const article = screen.getByRole('article', { name: 'bob' })
  assert.equal(article.querySelector('b'), null)
  assert.ok(article.textContent.includes('<b>gras</b>'))
  const body = within(article).getByText(/gras/)
  assert.equal(body.tagName, 'P')
  assert.ok(body.classList.contains('whitespace-pre-line'))
  assert.ok(within(article).getByRole('img', { name: '4 sur 5' }))
})

void test('ratings section: a deleted account is greyed and marked « compte supprimé »', () => {
  section({
    page: page({
      items: [
        view({
          deleted: true,
          answer: {
            text: 'Merci\nbeaucoup',
            at: new Date('2026-12-02T10:00:00Z'),
            ownerGone: true,
          },
        }),
      ],
    }),
  })
  const article = screen.getByRole('article', { name: 'bob' })
  const handle = within(article).getAllByText('bob')[0]
  assert.ok(handle?.classList.contains('text-muted-foreground'))
  assert.ok(within(article).getAllByText(/compte supprimé/).length >= 1)
  const answer = within(article).getByText(/Merci/)
  assert.ok(answer.classList.contains('whitespace-pre-line'))
  assert.ok(within(article).getByText(/Réponse de alice/))
})

void test('ratings section: why one may not write (sign in, follow first, own deck)', () => {
  const { rerender } = section({ page: page({ permission: 'signed_out' }) })
  assert.ok(screen.getByText(t.signIn))
  assert.equal(
    screen.getByRole('link', { name: t.signInLink }).getAttribute('href'),
    '/fr/connexion?next=/fr/d/alice/verbes',
  )
  const again = (permission: RatingsPage['permission']) => {
    rerender(
      <RatingsSection locale="fr" deckHandle="alice" {...props({ page: page({ permission }) })} />,
    )
  }
  again('not_following')
  assert.ok(screen.getByText(t.followFirst))
  assert.equal(screen.queryByRole('group', { name: t.yourRating }), null)
  again('own_subject')
  assert.ok(screen.getByText(t.ownDeck))
})

void test('ratings section: no handle yet → the sentence and the handle form first', () => {
  section({ page: page({ permission: 'no_identity' }) })
  assert.ok(screen.getByText(t.handleFirst))
  assert.ok(screen.getByRole('textbox'))
  assert.equal(screen.queryByRole('group', { name: t.yourRating }), null)
})

void test('ratings section: the form sends stars and comment; refusals are shown', async () => {
  const ok = fake()
  const { unmount } = section({}, ok.actions)
  const group = screen.getByRole('group', { name: t.yourRating })
  assert.equal(within(group).getAllByRole('radio').length, 5)
  assert.ok(within(group).getByLabelText('1 étoile'))
  fireEvent.click(within(group).getByLabelText('4 étoiles'))
  const comment = screen.getByLabelText(t.commentLabel)
  assert.equal(comment.getAttribute('maxlength'), '1000')
  assert.ok(screen.getByText(t.commentHint))
  fireEvent.change(comment, { target: { value: 'Bien' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.publish }))
  })
  assert.deepEqual(ok.calls.save, [[1, 4, 'Bien']])
  unmount()

  const refused = fake({ ok: false, error: 'rate_limited' })
  section({}, refused.actions)
  fireEvent.click(screen.getByLabelText('5 étoiles'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.publish }))
  })
  assert.equal(screen.getByRole('alert').textContent, t.errors.rate_limited)
})

void test('ratings section: no stars chosen asks for one, without calling the server', async () => {
  const { calls, actions } = fake()
  section({}, actions)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.publish }))
  })
  assert.equal(calls.save.length, 0)
  assert.equal(screen.getByRole('alert').textContent, t.errors.invalid_rating)
})

void test('ratings section: own hidden rating marked « Masqué par la modération », delete only', async () => {
  const { calls, actions } = fake()
  section(
    {
      page: page({
        permission: 'not_following',
        own: view({ id: 9, hidden: true, handle: 'moi' }),
      }),
    },
    actions,
  )
  assert.ok(screen.getByText(t.hiddenByModeration))
  assert.ok(screen.getByText(t.hiddenHelp))
  assert.equal(screen.queryByRole('button', { name: t.edit }), null)
  fireEvent.click(screen.getByRole('button', { name: t.delete }))
  assert.ok(screen.getByText(t.deleteConfirm))
  assert.equal(calls.remove.length, 0)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.deleteYes }))
  })
  assert.deepEqual(calls.remove, [[9]])
})

void test('ratings section: own rating can be edited, then saved', async () => {
  const { calls, actions } = fake()
  section({ page: page({ own: view({ id: 9, stars: 2, body: 'Bof' }) }) }, actions)
  assert.equal(screen.queryByRole('group', { name: t.yourRating }), null)
  fireEvent.click(screen.getByRole('button', { name: t.edit }))
  const group = screen.getByRole('group', { name: t.yourRating })
  assert.equal(within(group).getByLabelText<HTMLInputElement>('2 étoiles').checked, true)
  assert.equal(screen.getByLabelText<HTMLTextAreaElement>(t.commentLabel).value, 'Bof')
  fireEvent.click(within(group).getByLabelText('3 étoiles'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.save }))
  })
  assert.deepEqual(calls.save, [[1, 3, 'Bof']])
})

void test('ratings section: answer and report only where allowed; report sends reason and note', async () => {
  const { calls, actions } = fake()
  section(
    {
      page: page({
        items: [
          view({ id: 1, handle: 'bob', canAnswer: true }),
          view({ id: 2, handle: 'carl', canReport: true }),
          view({ id: 3, handle: 'dina', reported: true }),
          view({ id: 4, handle: 'eve' }),
        ],
      }),
    },
    actions,
  )
  const bob = screen.getByRole('article', { name: 'bob' })
  const carl = screen.getByRole('article', { name: 'carl' })
  const dina = screen.getByRole('article', { name: 'dina' })
  const eve = screen.getByRole('article', { name: 'eve' })
  assert.equal(within(bob).queryByText(t.report), null)
  assert.equal(within(eve).queryByText(t.report), null)
  assert.equal(within(eve).queryByRole('button', { name: t.answer }), null)
  assert.ok(within(dina).getByText(t.reported))

  fireEvent.click(within(bob).getByRole('button', { name: t.answer }))
  fireEvent.change(within(bob).getByLabelText(t.answerLabel), { target: { value: 'Merci' } })
  await act(async () => {
    fireEvent.click(within(bob).getByRole('button', { name: t.answerSubmit }))
  })
  assert.deepEqual(calls.answer, [[1, 'Merci']])

  assert.equal(within(carl).queryByRole('button', { name: t.answer }), null)
  const summary = within(carl).getByText(t.report)
  assert.equal(summary.tagName, 'SUMMARY')
  assert.equal(summary.getAttribute('aria-label'), t.reportLabel('carl'))
  assert.equal(within(carl).getByLabelText(t.reportNote).getAttribute('maxlength'), '500')
  fireEvent.change(within(carl).getByLabelText(t.reportReason), { target: { value: 'offensive' } })
  fireEvent.change(within(carl).getByLabelText(t.reportNote), { target: { value: 'Insultes' } })
  await act(async () => {
    fireEvent.click(within(carl).getByRole('button', { name: t.reportSubmit }))
  })
  assert.deepEqual(calls.report, [[2, 'offensive', 'Insultes']])
  assert.equal(within(carl).getByRole('status').textContent, t.reported)
})

void test('ratings section: an existing answer can be edited or deleted by the owner', async () => {
  const { calls, actions } = fake()
  section(
    {
      page: page({
        items: [
          view({
            id: 5,
            canAnswer: true,
            answer: { text: 'Merci', at: new Date('2026-12-02T10:00:00Z'), ownerGone: false },
          }),
        ],
      }),
    },
    actions,
  )
  const article = screen.getByRole('article', { name: 'bob' })
  assert.ok(within(article).getByText('Merci'))
  await act(async () => {
    fireEvent.click(within(article).getByRole('button', { name: t.answerDelete }))
  })
  assert.deepEqual(calls.removeAnswer, [[5]])
  fireEvent.click(within(article).getByRole('button', { name: t.answerEdit }))
  assert.equal(within(article).getByLabelText<HTMLTextAreaElement>(t.answerLabel).value, 'Merci')
})

void test('ratings section: older and newer links keep the edition', () => {
  const { rerender } = section({ page: page({ items: [view()], page: 2, pageCount: 3 }) })
  const nav = screen.getByRole('navigation', { name: t.pages })
  assert.equal(
    within(nav).getByRole('link', { name: t.newer }).getAttribute('href'),
    '/fr/d/alice/verbes?edition=fr&avis=1#avis',
  )
  assert.equal(
    within(nav).getByRole('link', { name: t.older }).getAttribute('href'),
    '/fr/d/alice/verbes?edition=fr&avis=3#avis',
  )
  rerender(
    <RatingsSection
      locale="fr"
      deckHandle="alice"
      {...props({ page: page({ items: [view()], page: 1, pageCount: 1 }) })}
    />,
  )
  assert.equal(screen.queryByRole('navigation', { name: t.pages }), null)
})

void test('deck page: the « Avis » section comes after the description, absent without ratings', () => {
  type Found = Extract<DeckPageResult, { kind: 'found' }>
  const edition = {
    code: 'fr',
    name: 'Verbes',
    description: 'Les verbes.',
    icon: null,
    languages: ['fr'],
    license: null,
    homepage: null,
    notes: 1,
    version: 'v1',
    receivedAt: new Date('2026-11-24T12:00:00Z'),
    versions: [{ version: 'v1', receivedAt: new Date('2026-11-24T12:00:00Z'), notes: 1 }],
    previews: 0,
  }
  const deck: Found = {
    kind: 'found',
    id: 1,
    handle: 'alice',
    deckId: 'verbes',
    status: 'approved',
    icon: null,
    editions: [edition],
    edition,
    address: () => 'https://hub.test/d/alice/verbes/fr/',
    preview: () => '/p',
  }
  const now = new Date('2026-11-26T12:00:00Z')
  const { container, rerender } = render(<DeckView locale="fr" page={deck} now={now} />)
  assert.equal(container.querySelector('#avis'), null)
  rerender(<DeckView locale="fr" page={deck} now={now} ratings={props()} />)
  const ids = [...container.querySelectorAll('section[id]')].map((node) => node.id)
  assert.ok(ids.indexOf('avis') > ids.indexOf('deck-description'))
  assert.ok(ids.indexOf('avis') < ids.indexOf('deck-history'))
})
