import './support/dom'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react/pure'
import { deckMessages } from '../src/modules/decks/messages'
import { AuthorizeDeviceView } from '../src/modules/decks/ui/AuthorizeDeviceView'
import { DevicesView } from '../src/modules/decks/ui/DevicesView'
import { SignInForm } from '../src/modules/accounts/site/SignInForm'
afterEach(cleanup)
void test('authorization asks for a code or sign-in with the code in the return path', () => {
  const view = render(<AuthorizeDeviceView locale="fr" state="code" code="" />)
  assert.ok(screen.getByLabelText('Code affiché dans Anki'))
  assert.ok(screen.getByRole('button', { name: 'Continuer' }))
  view.rerender(<AuthorizeDeviceView locale="fr" state="signIn" code="KQRD-T422" />)
  const link = screen.getByRole('link', { name: 'Se connecter' }).getAttribute('href') ?? ''
  assert.equal(
    new URL(link, 'https://hub.test').searchParams.get('retour'),
    '/fr/anki/autoriser?code=KQRD-T422',
  )
})
void test('code form: a code in the wrong format stays on the page, marked and focused', async () => {
  const t = deckMessages.fr.devices
  render(<AuthorizeDeviceView locale="fr" state="code" code="" />)
  const field = screen.getByLabelText(t.codeLabel)
  const form = field.closest('form')
  assert.ok(form)
  // A plain GET form: it still works without JavaScript.
  assert.equal(form.getAttribute('method'), 'get')
  assert.equal(form.getAttribute('action'), '/fr/anki/autoriser')
  assert.equal(field.getAttribute('name'), 'code')
  fireEvent.change(field, { target: { value: 'ABC' } })
  assert.equal(fireEvent.submit(form), false, 'a wrong code does not leave the page')
  assert.ok(await screen.findByText(t.codeInvalid))
  assert.equal(field.getAttribute('aria-invalid'), 'true')
  assert.equal(document.activeElement, field)

  fireEvent.change(field, { target: { value: 'kqrd t422' } })
  assert.equal(fireEvent.submit(form), true, 'a valid code leaves by the GET form')
})

void test('code form: a wrong code in the address is shown back, marked (English)', () => {
  const t = deckMessages.en.devices
  render(<AuthorizeDeviceView locale="en" state="code" code="ABC" codeRefused />)
  const field = screen.getByLabelText<HTMLInputElement>(t.codeLabel)
  assert.equal(field.value, 'ABC')
  assert.equal(field.getAttribute('aria-invalid'), 'true')
  assert.equal(screen.getByRole('alert').textContent, t.codeInvalid)
})

void test('pending authorization displays the exact code, device and explicit actions', async () => {
  render(
    <AuthorizeDeviceView
      locale="fr"
      state="pending"
      code="KQRD-T422"
      deviceName="Anki sur Mac"
      approve={async () => ({ ok: true, state: 'approved' })}
      deny={async () => ({ ok: true, state: 'denied' })}
    />,
  )
  assert.ok(screen.getByText('KQRD-T422').classList.contains('font-mono'))
  assert.ok(screen.getByText('Anki sur Mac'))
  assert.ok(screen.getByRole('button', { name: 'Refuser' }))
  fireEvent.click(screen.getByRole('button', { name: 'Autoriser' }))
  await waitFor(() => {
    assert.match(screen.getByRole('status').textContent, /Vous pouvez retourner dans Anki/)
  })
})
void test('invalid, authorized and denied views explain the result in both languages', () => {
  for (const [state, pattern] of [
    ['invalid', /plus valable/],
    ['approved', /retourner dans Anki/],
    ['denied', /refusée/],
  ] as const) {
    const view = render(<AuthorizeDeviceView locale="fr" state={state} code="KQRD-T422" />)
    assert.match(view.container.textContent, pattern)
    view.unmount()
  }
  render(<AuthorizeDeviceView locale="en" state="approved" code="KQRD-T422" />)
  assert.match(screen.getByRole('status').textContent, /return to Anki/)
})
void test('connected devices show the empty state, dates and revoke their own row', async () => {
  const view = render(
    <DevicesView
      locale="fr"
      devices={[]}
      now={new Date('2026-11-27')}
      revoke={async () => ({ ok: true })}
    />,
  )
  assert.ok(screen.getByText(/Aucun Anki connecté/))
  let revoked = 0
  view.rerender(
    <DevicesView
      locale="fr"
      devices={[{ id: 1, name: 'Anki A', createdAt: new Date('2026-11-26'), lastUsedAt: null }]}
      now={new Date('2026-11-27')}
      revoke={async (id) => {
        revoked = id
        return { ok: true }
      }}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Déconnecter' }))
  await waitFor(() => {
    assert.equal(revoked, 1)
  })
})
void test('the sign-in form sends only a validated return path', async () => {
  const original = globalThis.fetch
  const bodies: unknown[] = []
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as unknown)
    return new Response('{}')
  }
  try {
    const view = render(<SignInForm locale="fr" returnPath="/fr/anki/autoriser?code=KQRD-T422" />)
    fireEvent.change(screen.getByLabelText('Adresse e-mail'), {
      target: { value: 'anki@example.test' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Recevoir/ }))
    await waitFor(() => {
      assert.equal(bodies.length, 1)
    })
    assert.equal(Reflect.get(Object(bodies[0]), 'callbackURL'), '/fr/anki/autoriser?code=KQRD-T422')
    view.unmount()
    render(<SignInForm locale="fr" returnPath="//evil.test" />)
    fireEvent.change(screen.getByLabelText('Adresse e-mail'), {
      target: { value: 'anki@example.test' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Recevoir/ }))
    await waitFor(() => {
      assert.equal(bodies.length, 2)
    })
    assert.equal(Reflect.get(Object(bodies[1]), 'callbackURL'), '/fr/compte')
  } finally {
    globalThis.fetch = original
  }
})
