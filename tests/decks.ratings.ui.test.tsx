import './support/dom'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { ReactElement } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react/pure'
import type { RatingsPage, RatingView } from '../src/modules/decks/application/ratings'
import { catalogueMessages } from '../src/modules/decks/catalogue-messages'
import { deckMessages } from '../src/modules/decks/messages'
import {
  RatingsSection,
  type RatingActions,
  type RatingsProps,
} from '../src/modules/decks/ui/RatingsSection'
import type { RatingResult } from '../src/modules/decks/ui/results'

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
  assert.ok(handle?.classList.contains('wrap-anywhere'))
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
  assert.deepEqual(ok.calls.save, [[1, { stars: 4, body: 'Bien' }]])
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
  const first = screen.getByLabelText<HTMLInputElement>('1 étoile')
  assert.equal(document.activeElement, first, 'the first star takes the focus')
  assert.equal(first.getAttribute('aria-invalid'), 'true')
})

void test('ratings section: a comment too long is refused in the browser, under its field', async () => {
  const { calls, actions } = fake()
  section({}, actions)
  fireEvent.click(screen.getByLabelText('4 étoiles'))
  const comment = screen.getByLabelText(t.commentLabel)
  // maxlength stops typing, not a pasted or scripted value: the schema checks it too.
  fireEvent.change(comment, { target: { value: 'x'.repeat(1001) } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.publish }))
  })
  assert.equal(calls.save.length, 0)
  assert.equal(screen.getByRole('alert').textContent, t.errors.too_long)
  assert.equal(comment.getAttribute('aria-invalid'), 'true')
  assert.equal(document.activeElement, comment)
})

void test('ratings section: a refusal of the server on a field is shown under it', async () => {
  const refused = fake({ ok: false, error: 'too_long' })
  section({}, refused.actions)
  fireEvent.click(screen.getByLabelText('4 étoiles'))
  const comment = screen.getByLabelText(t.commentLabel)
  fireEvent.change(comment, { target: { value: 'Bien' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.publish }))
  })
  assert.equal(refused.calls.save.length, 1)
  assert.equal(comment.getAttribute('aria-invalid'), 'true')
  assert.equal(document.activeElement, comment)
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
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))
  assert.equal(screen.queryByText(t.deleteConfirm), null)
  assert.ok(screen.getByRole('button', { name: t.delete }))
  assert.equal(calls.remove.length, 0)
  fireEvent.click(screen.getByRole('button', { name: t.delete }))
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
  assert.deepEqual(calls.save, [[1, { stars: 3, body: 'Bof' }]])
})

void test('own rating: an edit shows the new stars at once, before the server answers', async () => {
  let answer: (result: RatingResult) => void = () => undefined
  const saves: unknown[][] = []
  const actions: RatingActions = {
    ...fake().actions,
    save: (...args) => {
      saves.push(args)
      return new Promise<RatingResult>((resolve) => {
        answer = resolve
      })
    },
  }
  const own = view({ id: 9, stars: 2, body: 'Bof' })
  const { rerender } = section({ page: page({ own }) }, actions)
  assert.ok(screen.getByRole('img', { name: t.stars(2) }))
  fireEvent.click(screen.getByRole('button', { name: t.edit }))
  fireEvent.click(screen.getByLabelText('5 étoiles'))
  fireEvent.change(screen.getByLabelText(t.commentLabel), { target: { value: 'Super' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.save }))
  })
  // Still waiting for the server: the form is closed, the new rating already shown.
  assert.deepEqual(saves, [[1, { stars: 5, body: 'Super' }]])
  assert.equal(screen.queryByRole('group', { name: t.yourRating }), null)
  assert.ok(screen.getByRole('img', { name: t.stars(5) }))
  assert.ok(screen.getByText('Super'))
  assert.equal(document.activeElement, screen.getByRole('button', { name: t.edit }))
  // The server accepts; the refreshed page brings the saved rating.
  await act(async () => {
    rerender(
      <RatingsSection
        locale="fr"
        deckHandle="alice"
        {...props({ page: page({ own: { ...own, stars: 5, body: 'Super' } }) }, actions)}
      />,
    )
    answer({ ok: true })
  })
  assert.ok(screen.getByRole('img', { name: t.stars(5) }))
  assert.equal(screen.queryByRole('alert'), null)
})

void test('own rating: a refused edit goes back to the saved stars and opens the form again', async () => {
  let answer: (result: RatingResult) => void = () => undefined
  const actions: RatingActions = {
    ...fake().actions,
    save: () =>
      new Promise<RatingResult>((resolve) => {
        answer = resolve
      }),
  }
  section({ page: page({ own: view({ id: 9, stars: 2, body: 'Bof' }) }) }, actions)
  fireEvent.click(screen.getByRole('button', { name: t.edit }))
  fireEvent.click(screen.getByLabelText('5 étoiles'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.save }))
  })
  assert.ok(screen.getByRole('img', { name: t.stars(5) }))
  await act(async () => {
    answer({ ok: false, error: 'rate_limited' })
  })
  // Rolled back, and the form is open again with what was typed and why it was refused.
  assert.ok(screen.getByRole('img', { name: t.stars(2) }))
  assert.equal(screen.getByLabelText<HTMLInputElement>('5 étoiles').checked, true)
  assert.equal(screen.getByRole('alert').textContent, t.errors.rate_limited)
})

void test('own rating: an edit the server refuses on a field marks and focuses it', async () => {
  const { actions } = fake({ ok: false, error: 'too_long' })
  section({ page: page({ own: view({ id: 9, stars: 2, body: 'Bof' }) }) }, actions)
  fireEvent.click(screen.getByRole('button', { name: t.edit }))
  fireEvent.change(screen.getByLabelText(t.commentLabel), { target: { value: 'Long' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.save }))
  })
  const comment = await screen.findByLabelText<HTMLTextAreaElement>(t.commentLabel)
  assert.equal(comment.value, 'Long')
  assert.equal(comment.getAttribute('aria-invalid'), 'true')
  assert.equal(document.activeElement, comment)
  assert.equal(screen.getByRole('alert').textContent, t.errors.too_long)
})

void test('answer form: an empty answer is refused in the browser, under the field', async () => {
  const { calls, actions } = fake()
  section({ page: page({ items: [view({ id: 1, canAnswer: true })] }) }, actions)
  const article = screen.getByRole('article', { name: 'bob' })
  fireEvent.click(within(article).getByRole('button', { name: t.answer }))
  fireEvent.change(within(article).getByLabelText(t.answerLabel), { target: { value: '   ' } })
  await act(async () => {
    fireEvent.click(within(article).getByRole('button', { name: t.answerSubmit }))
  })
  assert.equal(calls.answer.length, 0)
  const field = within(article).getByLabelText(t.answerLabel)
  assert.equal(within(article).getByRole('alert').textContent, t.errors.empty_answer)
  assert.equal(field.getAttribute('aria-invalid'), 'true')
  assert.equal(document.activeElement, field)
})

void test('report form: a note too long is refused in the browser, under the field', async () => {
  const { calls, actions } = fake()
  section({ page: page({ items: [view({ id: 2, handle: 'carl', canReport: true })] }) }, actions)
  const carl = screen.getByRole('article', { name: 'carl' })
  const note = within(carl).getByLabelText(t.reportNote)
  fireEvent.change(note, { target: { value: 'x'.repeat(501) } })
  await act(async () => {
    fireEvent.click(within(carl).getByRole('button', { name: t.reportSubmit }))
  })
  assert.equal(calls.report.length, 0)
  assert.equal(within(carl).getByRole('alert').textContent, t.errors.too_long)
  assert.equal(note.getAttribute('aria-invalid'), 'true')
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
  assert.deepEqual(calls.answer, [[1, { text: 'Merci' }]])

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
  assert.deepEqual(calls.report, [[2, { reason: 'offensive', note: 'Insultes' }]])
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

void test('ratings section: empty stars use the strong border token (3:1 non-text contrast)', () => {
  section({ page: page({ items: [view({ stars: 2 })] }) })
  const stars = within(screen.getByRole('article', { name: 'bob' })).getByRole('img', {
    name: '2 sur 5',
  })
  const glyphs = Array.from(stars.children)
  assert.equal(glyphs.filter((g) => g.classList.contains('text-border-strong')).length, 3)
  assert.equal(glyphs.filter((g) => g.classList.contains('text-border')).length, 0)
})

void test('ratings section in English: « 1 review » singular, « 2 reviews » plural', () => {
  const en = catalogueMessages.en.ratings
  const { rerender } = render(
    <RatingsSection
      locale="en"
      deckHandle="alice"
      {...props({ page: page({ summary: { average: 5, count: 1 } }) })}
    />,
  )
  assert.ok(screen.getByRole('heading', { level: 2, name: en.title }))
  assert.ok(screen.getByText('5.0 out of 5 · 1 review'))
  rerender(
    <RatingsSection
      locale="en"
      deckHandle="alice"
      {...props({ page: page({ summary: { average: 4.5, count: 2 } }) })}
    />,
  )
  assert.ok(screen.getByText('4.5 out of 5 · 2 reviews'))
})

void test('ratings section: a lost session or the maintenance says the common sentence', async () => {
  const common = deckMessages.fr.common
  const signedOut = fake({ ok: false, error: 'signed_out' })
  const first = section({}, signedOut.actions)
  fireEvent.click(screen.getByLabelText('3 étoiles'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.publish }))
  })
  assert.equal(screen.getByRole('alert').textContent, common.signedOut)
  first.unmount()

  const maintenance = fake({ ok: false, error: 'maintenance' })
  section({}, maintenance.actions)
  fireEvent.click(screen.getByLabelText('3 étoiles'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.publish }))
  })
  assert.equal(screen.getByRole('alert').textContent, common.maintenance)
})

void test('answer form: « Annuler » closes it and drops the typed text', () => {
  const { actions } = fake()
  section({ page: page({ items: [view({ id: 1, canAnswer: true })] }) }, actions)
  const article = screen.getByRole('article', { name: 'bob' })
  fireEvent.click(within(article).getByRole('button', { name: t.answer }))
  fireEvent.change(within(article).getByLabelText(t.answerLabel), {
    target: { value: 'Brouillon' },
  })
  fireEvent.click(within(article).getByRole('button', { name: deckMessages.fr.common.cancel }))
  assert.equal(within(article).queryByLabelText(t.answerLabel), null)
  const reopen = within(article).getByRole('button', { name: t.answer })
  assert.ok(document.activeElement === reopen, 'focus returns to « Répondre »')
  fireEvent.click(reopen)
  assert.equal(within(article).getByLabelText<HTMLTextAreaElement>(t.answerLabel).value, '')
})

void test('own rating: « Annuler » closes the edit form and drops unsaved changes', () => {
  const { calls, actions } = fake()
  section({ page: page({ own: view({ id: 9, stars: 2, body: 'Bof' }) }) }, actions)
  fireEvent.click(screen.getByRole('button', { name: t.edit }))
  fireEvent.click(screen.getByLabelText('5 étoiles'))
  fireEvent.change(screen.getByLabelText(t.commentLabel), { target: { value: 'Changé' } })
  fireEvent.click(screen.getByRole('button', { name: deckMessages.fr.common.cancel }))
  assert.equal(screen.queryByRole('group', { name: t.yourRating }), null)
  assert.equal(calls.save.length, 0)
  const edit = screen.getByRole('button', { name: t.edit })
  assert.ok(document.activeElement === edit, 'focus returns to « Modifier mon avis »')
  fireEvent.click(edit)
  assert.equal(screen.getByLabelText<HTMLInputElement>('2 étoiles').checked, true)
  assert.equal(screen.getByLabelText<HTMLTextAreaElement>(t.commentLabel).value, 'Bof')
})

void test('focus: after a first « Publier », the section heading takes it', async () => {
  const { actions } = fake()
  section({}, actions)
  fireEvent.click(screen.getByLabelText('4 étoiles'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.publish }))
  })
  assert.ok(document.activeElement === screen.getByRole('heading', { level: 2, name: t.title }))
})

void test('focus: after a confirmed delete, the section heading takes it', async () => {
  const { actions } = fake()
  section({ page: page({ own: view({ id: 9 }) }) }, actions)
  fireEvent.click(screen.getByRole('button', { name: t.delete }))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.deleteYes }))
  })
  assert.ok(document.activeElement === screen.getByRole('heading', { level: 2, name: t.title }))
})

void test('focus: a refused delete keeps the focus where it was', async () => {
  const { actions } = fake({ ok: false, error: 'rate_limited' })
  section({ page: page({ own: view({ id: 9 }) }) }, actions)
  fireEvent.click(screen.getByRole('button', { name: t.delete }))
  const yes = screen.getByRole('button', { name: t.deleteYes })
  yes.focus()
  await act(async () => {
    fireEvent.click(yes)
  })
  assert.ok(document.activeElement !== screen.getByRole('heading', { level: 2, name: t.title }))
})

void test('focus: after a report, the « Signalé, merci. » line takes it', async () => {
  const { actions } = fake()
  section({ page: page({ items: [view({ id: 2, handle: 'carl', canReport: true })] }) }, actions)
  const carl = screen.getByRole('article', { name: 'carl' })
  await act(async () => {
    fireEvent.click(within(carl).getByRole('button', { name: t.reportSubmit }))
  })
  const status = within(carl).getByRole('status')
  assert.equal(status.textContent, t.reported)
  assert.ok(document.activeElement === status, 'focus is on the status line')
})

const rerenderWith = (rerender: (ui: ReactElement) => void, over: Partial<RatingsProps>) => {
  rerender(<RatingsSection locale="fr" deckHandle="alice" {...props(over)} />)
}

void test('focus: once the page refreshes after a report, the confirmation keeps the focus', async () => {
  const { actions } = fake()
  const { rerender } = section(
    { page: page({ items: [view({ id: 2, handle: 'carl', canReport: true })] }) },
    actions,
  )
  const carl = screen.getByRole('article', { name: 'carl' })
  await act(async () => {
    fireEvent.click(within(carl).getByRole('button', { name: t.reportSubmit }))
  })
  const status = within(carl).getByRole('status')
  rerenderWith(rerender, {
    actions,
    page: page({ items: [view({ id: 2, handle: 'carl', canReport: false, reported: true })] }),
  })
  const after = within(screen.getByRole('article', { name: 'carl' })).getByRole('status')
  assert.ok(after === status, 'same element')
  assert.ok(document.activeElement === after)
})

void test('focus: after an answer is saved and the page refreshes, the button keeps the focus', async () => {
  const { actions } = fake()
  const owner = (text: string | null) =>
    page({
      items: [
        view({
          id: 1,
          canAnswer: true,
          answer: text ? { text, at: new Date('2026-12-02T10:00:00Z'), ownerGone: false } : null,
        }),
      ],
    })
  const { rerender } = section({ page: owner(null) }, actions)
  const article = () => screen.getByRole('article', { name: 'bob' })
  fireEvent.click(within(article()).getByRole('button', { name: t.answer }))
  fireEvent.change(within(article()).getByLabelText(t.answerLabel), { target: { value: 'Merci' } })
  await act(async () => {
    fireEvent.click(within(article()).getByRole('button', { name: t.answerSubmit }))
  })
  rerenderWith(rerender, { actions, page: owner('Merci') })
  const edit = within(article()).getByRole('button', { name: t.answerEdit })
  assert.ok(document.activeElement === edit)
  fireEvent.click(edit)
  assert.equal(within(article()).getByLabelText<HTMLTextAreaElement>(t.answerLabel).value, 'Merci')
})

void test('focus: after an answer is deleted and the page refreshes, « Répondre » has the focus', async () => {
  const { actions } = fake()
  const answered = page({
    items: [
      view({
        id: 1,
        canAnswer: true,
        answer: { text: 'Merci', at: new Date('2026-12-02T10:00:00Z'), ownerGone: false },
      }),
    ],
  })
  const { rerender } = section({ page: answered }, actions)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.answerDelete }))
  })
  rerenderWith(rerender, {
    actions,
    page: page({ items: [view({ id: 1, canAnswer: true })] }),
  })
  assert.ok(document.activeElement === screen.getByRole('button', { name: t.answer }))
})
