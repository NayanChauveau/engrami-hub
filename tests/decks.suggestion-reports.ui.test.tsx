import './support/dom'
import './support/query-timers'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { afterEach, test } from 'node:test'
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react/pure'
import { suggestionReportEmail } from '../src/modules/decks/adapters/email/suggestion-report-notice'
import { catalogueMessages } from '../src/modules/decks/catalogue-messages'
import { githubIssueLink } from '../src/modules/decks/domain/suggestion-report'
import { SuggestionReportView } from '../src/modules/decks/ui/SuggestionReportView'
import type { SuggestionReportResult } from '../src/modules/decks/ui/results'

// « Signaler un abus »: the public report page (token checked, optional note, thanks, a neutral
// invalid page), the editor's e-mail (no learner data) and the administration's list.

registerHooks({
  load(url, context, next) {
    return /\.s?css$/.test(url)
      ? { format: 'module', source: 'export default {}', shortCircuit: true }
      : next(url, context)
  },
})
class NoIntersection {
  observe = () => undefined
  unobserve = () => undefined
  disconnect = () => undefined
  takeRecords = () => []
}
for (const scope of [globalThis, window])
  if (!('IntersectionObserver' in scope))
    Object.assign(scope, { IntersectionObserver: NoIntersection })

const originalFetch = globalThis.fetch
afterEach(() => {
  cleanup()
  globalThis.fetch = originalFetch
})
const t = catalogueMessages.fr.suggestionReport
const te = catalogueMessages.en.suggestionReport

const facts = {
  deckName: 'Capitales',
  field: 'Back',
  issueUrl: 'https://github.com/ada/capitales/issues/7',
}

function mount(
  state: Parameters<typeof SuggestionReportView>[0]['state'],
  answer: SuggestionReportResult | Error = { ok: true },
  locale: 'fr' | 'en' = 'fr',
) {
  const calls: [number, string, string][] = []
  render(
    <SuggestionReportView
      locale={locale}
      state={state}
      report={async (id, token, note) => {
        calls.push([id, token, note])
        if (answer instanceof Error) throw answer
        return answer
      }}
    />,
  )
  return calls
}
const form = (): Extract<
  Parameters<typeof SuggestionReportView>[0]['state'],
  { kind: 'form' }
> => ({
  kind: 'form',
  id: 12,
  token: 'tok',
  ...facts,
})
const submit = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.submit }))
  })
}

void test('a valid link shows the deck, the field and the issue; the note is optional and thanked', async () => {
  const calls = mount(form())
  assert.ok(screen.getByText('Capitales'))
  assert.ok(screen.getByText('Back'))
  const link = screen.getByRole('link', { name: t.issue })
  assert.equal(link.getAttribute('href'), facts.issueUrl)
  await submit()
  assert.deepEqual(calls, [[12, 'tok', '']])
  const status = screen.getByRole('status')
  assert.equal(status.textContent, t.thanks)
  assert.equal(document.activeElement, status)
})

void test('the note goes to the server; it is limited to 1,000 characters', async () => {
  const calls = mount(form())
  const box = screen.getByLabelText(t.note)
  assert.equal(box.getAttribute('maxlength'), '1000')
  fireEvent.change(box, { target: { value: 'Insulte dans la réponse' } })
  await submit()
  assert.deepEqual(calls, [[12, 'tok', 'Insulte dans la réponse']])
})

void test('an issue address that is not on GitHub is not linked', () => {
  mount({ ...form(), issueUrl: 'https://evil.example/x' })
  assert.equal(screen.queryByRole('link', { name: t.issue }), null)
  assert.equal(
    githubIssueLink('https://github.com/a/b/issues/1'),
    'https://github.com/a/b/issues/1',
  )
  assert.equal(githubIssueLink('http://github.com/a/b'), null)
  assert.equal(githubIssueLink('https://github.com.evil.test/a'), null)
  assert.equal(githubIssueLink(null), null)
})

void test('a refusal of the server is said, and the form stays', async () => {
  mount(form(), { ok: false, error: 'rate_limited' })
  await submit()
  assert.ok(screen.getByText(t.errors.rate_limited))
  cleanup()
  mount(form(), { ok: false, error: 'invalid_link' })
  await submit()
  assert.ok(screen.getByText(t.errors.invalid_link))
  cleanup()
  mount(form(), new Error('network'))
  await submit()
  assert.ok(screen.getByText(t.errors.other))
  assert.ok(screen.getByRole('button', { name: t.submit }))
})

void test('a wrong, missing or unknown link is the same neutral page, in both languages', () => {
  mount({ kind: 'invalid' })
  assert.ok(screen.getByRole('heading', { name: t.invalidTitle }))
  assert.equal(t.invalidTitle, 'Lien invalide')
  assert.equal(screen.queryByRole('button', { name: t.submit }), null)
  cleanup()
  mount({ kind: 'invalid' }, { ok: true }, 'en')
  assert.equal(te.invalidTitle, 'Invalid link')
  assert.ok(screen.getByRole('heading', { name: te.invalidTitle }))
})

void test('the editor’s e-mail names the deck, the issue, the suggestion and the count, nothing else', () => {
  const email = suggestionReportEmail({
    to: 'team@example.test',
    origin: 'https://engrami.test',
    admin: '/admin',
    id: 12,
    count: 3,
    deck: { handle: 'ada', deckId: 'demo-deck' },
    deckName: 'Capitales',
    issueUrl: 'https://github.com/ada/capitales/issues/7',
  })
  assert.equal(email.kind, 'suggestionReport')
  assert.equal(email.to, 'team@example.test')
  assert.match(email.subject, /ada\/demo-deck/)
  for (const wanted of [
    'Capitales',
    'https://engrami.test/fr/d/ada/demo-deck',
    'https://github.com/ada/capitales/issues/7',
    '12',
    '3',
    'https://engrami.test/admin',
  ])
    assert.ok(email.text.includes(wanted), wanted)
  assert.ok(!/\?t=|token/i.test(email.text))
  const other = suggestionReportEmail({
    to: 'team@example.test',
    origin: 'https://engrami.test',
    admin: '/admin',
    id: 13,
    count: 1,
    deck: null,
    deckName: '',
    issueUrl: 'https://evil.example/x',
  })
  assert.ok(!other.text.includes('evil.example'))
})

// The administration's list, inside Payload's real config and the App Router's context.
interface Call {
  url: string
  init: RequestInit
}
function serve(answer: () => Response) {
  const calls: Call[] = []
  globalThis.fetch = (input, init) => {
    calls.push({
      url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      init: init ?? {},
    })
    return Promise.resolve(answer())
  }
  return calls
}
const row = {
  id: 12,
  deck: 'ada/demo-deck',
  page: '/fr/d/ada/demo-deck',
  deckName: 'Capitales',
  field: 'Back',
  issueUrl: 'https://github.com/ada/capitales/issues/7' as string | null,
  createdAt: '27 déc. 2026, 10:00',
  reportedAt: '28 déc. 2026, 09:30',
  count: 3 as number | null,
  note: 'Insulte dans la réponse',
  canBlock: true,
}
async function renderList(rows: (typeof row)[]) {
  const [{ ConfigProvider }, { AppRouterContext }, { ReportedSuggestionList }] = await Promise.all([
    import('@payloadcms/ui'),
    import('next/dist/shared/lib/app-router-context.shared-runtime'),
    import('../src/modules/decks/admin/ReportedSuggestionList'),
  ])
  const refreshed = { count: 0 }
  const router = {
    refresh: () => {
      refreshed.count++
    },
    push: () => undefined,
    replace: () => undefined,
    prefetch: () => undefined,
    back: () => undefined,
    forward: () => undefined,
  }
  const config = {
    serverURL: 'https://site.example.test',
    routes: { api: '/api', admin: '/admin' },
    collections: [],
    globals: [],
  }
  const wrap = (children: ReactNode) => (
    <AppRouterContext.Provider value={router as never}>
      <ConfigProvider config={config as never}>{children}</ConfigProvider>
    </AppRouterContext.Provider>
  )
  render(wrap(<ReportedSuggestionList reports={rows} />))
  return refreshed
}

void test('admin: the list shows deck, field, issue, dates, the account’s count and the note', async () => {
  await renderList([row])
  const item = screen.getByRole('listitem', { name: /ada\/demo-deck/ })
  assert.equal(
    screen.getByRole('link', { name: /ada\/demo-deck/ }).getAttribute('href'),
    '/fr/d/ada/demo-deck',
  )
  assert.equal(
    screen.getByRole('link', { name: /issue/i }).getAttribute('href'),
    'https://github.com/ada/capitales/issues/7',
  )
  for (const text of [
    'Back',
    '27 déc. 2026, 10:00',
    '28 déc. 2026, 09:30',
    'Insulte dans la réponse',
  ])
    assert.ok(item.textContent.includes(text), text)
  assert.match(item.textContent, /3 suggestions/)
})

void test('admin: an empty queue says so', async () => {
  await renderList([])
  assert.ok(screen.getByText('Aucune suggestion signalée.'))
})

void test('admin: « Ignorer » posts the dismissal and refreshes', async () => {
  const calls = serve(() => Response.json({ ok: true }))
  const refreshed = await renderList([row])
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Ignorer/ }))
  })
  await waitFor(() => {
    assert.equal(calls.length, 1)
  })
  const [call] = calls
  assert.ok(call)
  assert.equal(call.url, 'https://site.example.test/api/card-suggestions/12/dismiss')
  assert.equal(call.init.method, 'POST')
  assert.equal(refreshed.count, 1)
})

void test('admin: « Bloquer » needs a reason, then posts it', async () => {
  const calls = serve(() => Response.json({ ok: true }))
  await renderList([row])
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Bloquer/ }))
  })
  const confirm = screen.getByRole<HTMLButtonElement>('button', { name: 'Confirmer le blocage' })
  assert.equal(confirm.disabled, true)
  const reason = screen.getByLabelText('Raison du blocage')
  assert.equal(reason.getAttribute('maxlength'), '1000')
  fireEvent.change(reason, { target: { value: 'Insultes répétées' } })
  assert.equal(confirm.disabled, false)
  await act(async () => {
    fireEvent.click(confirm)
  })
  await waitFor(() => {
    assert.equal(calls.length, 1)
  })
  const [call] = calls
  assert.ok(call)
  assert.equal(call.url, 'https://site.example.test/api/card-suggestions/12/block')
  assert.deepEqual(JSON.parse(call.init.body as string), { reason: 'Insultes répétées' })
})

void test('admin: an account already erased cannot be blocked; a refusal is shown', async () => {
  const calls = serve(() => Response.json({ message: 'Signalement introuvable.' }, { status: 404 }))
  await renderList([{ ...row, canBlock: false, count: null }])
  assert.equal(screen.queryByRole('button', { name: /Bloquer/ }), null)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Ignorer/ }))
  })
  await screen.findByText('Signalement introuvable.')
  assert.equal(calls.length, 1)
})
