// src/core/admin/components/InviteAdministrator.tsx: React Hook Form and zod, the first wrong field
// focused, and the invitation as a mutation that is never optimistic.
import './support/dom'
import './support/query-timers'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { afterEach, test } from 'node:test'
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react/pure'

// @payloadcms/ui imports its stylesheets; Node cannot load CSS, so they load as empty modules here.
registerHooks({
  load(url, context, next) {
    return /\.s?css$/.test(url)
      ? { format: 'module', source: 'export default {}', shortCircuit: true }
      : next(url, context)
  },
})
// Payload's tooltip (CopyToClipboard) watches itself with an IntersectionObserver, which jsdom lacks.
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
/** The form around a button: always there in these tests. */
function formOf(button: HTMLElement): HTMLFormElement {
  const form = button.closest('form')
  assert.ok(form)
  return form
}

afterEach(() => {
  cleanup()
  globalThis.fetch = originalFetch
})

const json = (value: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(value), { status }))
interface Call {
  url: string
  init: RequestInit
}
function serve(answer: () => Promise<Response>) {
  const calls: Call[] = []
  globalThis.fetch = (input, init) => {
    calls.push({
      url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      init: init ?? {},
    })
    return answer()
  }
  return calls
}

/** The invitation inside Payload's real config and the App Router's context (refresh counted). */
async function renderInvite() {
  const [{ ConfigProvider }, { AppRouterContext }, { InviteAdministrator }] = await Promise.all([
    import('@payloadcms/ui'),
    import('next/dist/shared/lib/app-router-context.shared-runtime'),
    import('../src/core/admin/components/InviteAdministrator'),
  ])
  const router = { refreshed: 0 }
  const value = {
    refresh: () => {
      router.refreshed++
    },
    push: () => undefined,
    replace: () => undefined,
    prefetch: () => undefined,
    back: () => undefined,
    forward: () => undefined,
  }
  const config = {
    serverURL: 'https://site.example.test',
    routes: { api: '/api' },
    collections: [],
    globals: [],
  }
  const wrap = (children: ReactNode) => (
    <AppRouterContext.Provider value={value as never}>
      <ConfigProvider config={config as never}>{children}</ConfigProvider>
    </AppRouterContext.Provider>
  )
  render(wrap(<InviteAdministrator />))
  return router
}
const email = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Email' })
const name = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' })
function type(values: { email: string; name: string }) {
  fireEvent.change(email(), { target: { value: values.email } })
  fireEvent.change(name(), { target: { value: values.name } })
}
const submit = () => {
  fireEvent.submit(formOf(screen.getByRole('button', { name: 'Send the invitation' })))
}

void test('invite: wrong fields are named under them, the first focused, nothing sent', async () => {
  const calls = serve(() => json({}))
  await renderInvite()
  type({ email: 'not-an-email', name: '  ' })
  submit()
  await screen.findByText('Enter a valid email address.')
  screen.getByText('Enter a name, 100 characters at most.')
  assert.equal(email().getAttribute('aria-invalid'), 'true')
  await waitFor(() => {
    assert.equal(document.activeElement === email(), true)
  })
  assert.equal(calls.length, 0)
})

void test('invite: the trimmed invitation is posted, said sent, and the form emptied', async () => {
  let answer!: (response: Response) => void
  const calls = serve(
    () =>
      new Promise((resolve) => {
        answer = resolve
      }),
  )
  const router = await renderInvite()
  type({ email: ' new@example.test ', name: ' New Admin ' })
  submit()
  const busy = await screen.findByRole<HTMLButtonElement>('button', { name: 'Inviting…' })
  assert.equal(busy.disabled, true)
  const [call] = calls
  assert.ok(call)
  assert.equal(call.url, 'https://site.example.test/api/users/invite')
  assert.equal(call.init.credentials, 'include')
  assert.equal(typeof call.init.body, 'string')
  assert.deepEqual(JSON.parse(call.init.body as string), {
    email: 'new@example.test',
    name: 'New Admin',
  })
  await act(async () => {
    answer(new Response(JSON.stringify({ delivery: 'email', email: 'new@example.test' })))
    await Promise.resolve()
  })
  await screen.findByText('Invitation sent to new@example.test.')
  assert.equal(router.refreshed, 1)
  assert.equal(email().value, '')
})

void test('invite: with emails simulated, the link is shown once', async () => {
  serve(() =>
    json({
      delivery: 'link',
      email: 'new@example.test',
      link: 'https://site.example.test/admin/reset/abc',
      expiresAt: '2027-01-02T10:00:00.000Z',
    }),
  )
  await renderInvite()
  type({ email: 'new@example.test', name: 'New Admin' })
  submit()
  const link = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Invitation link' })
  assert.equal(link.value, 'https://site.example.test/admin/reset/abc')
})

for (const [answer, message] of [
  [() => json({ message: 'Already an administrator.' }, 409), 'Already an administrator.'],
  [() => json({}, 500), 'The invitation failed.'],
  [() => json({ delivery: 'nope' }), 'The invitation failed.'],
  [() => Promise.reject(new TypeError('network')), 'The invitation failed.'],
] as const)
  void test(`invite: a failure reads « ${message} », the typing stays`, async () => {
    serve(answer)
    await renderInvite()
    type({ email: 'new@example.test', name: 'New Admin' })
    submit()
    await screen.findByText(message)
    assert.equal(email().value, 'new@example.test')
  })
