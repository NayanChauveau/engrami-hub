// « Sessions ouvertes » on « Mon compte » (CPT-103, CPT-104; Site-Compte, Site-Compte-mobile).
import './support/dom'
import './support/query-timers'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react/pure'
import { AccountDevices } from '../src/modules/accounts/site/AccountDevices'
import { AccountPasskeys } from '../src/modules/accounts/site/AccountPasskeys'
import { PasskeyOffer } from '../src/modules/accounts/site/PasskeyOffer'
import { PASSKEY_OFFER_ASKED } from '../src/modules/accounts/ui/use-passkey-offer'
import { signInWithPasskey } from '../src/modules/accounts/ui/passkey-browser'
import { passkeysFrom } from '../src/modules/accounts/ui/use-account-passkeys'
import { passkeyDeviceOf } from '../src/modules/accounts/ui/passkey-browser'
import { accountMessages } from '../src/modules/accounts/messages'
import { devicesFrom, lastUsedText } from '../src/modules/accounts/ui/use-account-devices'
import { makeQueryClient } from '../src/core/query/query-client'

const now = new Date('2027-03-01T10:00:00.000Z')
const day = 24 * 60 * 60 * 1000
const t = accountMessages.fr.account
const originalFetch = globalThis.fetch

const sessions = (ids: readonly string[]) => ({
  sessions: [
    {
      id: 's1',
      client: 'web',
      device: 'iPhone · Safari',
      lastUsedAt: now.toISOString(),
      current: true,
    },
    {
      id: 's2',
      client: 'app',
      device: 'iPhone · app Atelier',
      lastUsedAt: new Date(now.getTime() - 3 * day).toISOString(),
      current: false,
      token: 'jamais montré',
    },
    {
      id: 's3',
      client: 'web',
      device: null,
      lastUsedAt: new Date(now.getTime() - 14 * day).toISOString(),
    },
  ].filter((row) => ids.includes(row.id)),
})

/** The site as the list reads it: the sessions left, and the closings it is asked for. */
function fakeSite(options: { closeCurrent?: boolean } = {}) {
  let left = ['s1', 's2', 's3']
  const closed: unknown[] = []
  globalThis.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.endsWith('/account/devices')) return Promise.resolve(Response.json(sessions(left)))
    if (url.endsWith('/account/devices/close')) {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { id: string }
      closed.push(body)
      left = left.filter((id) => id !== body.id)
      return Promise.resolve(
        Response.json({ status: true, current: options.closeCurrent === true }),
      )
    }
    return Promise.resolve(new Response('{}', { status: 404 }))
  }
  return { closed }
}

/** The element at `index`, which the test expects to be there. */
function only(elements: readonly HTMLElement[], index: number): HTMLElement {
  const element = elements[index]
  if (!element) throw new Error(`Pas d’élément ${String(index)}`)
  return element
}

// A cache for each test: the page's shared one would carry a list from one test to the next.
let client = makeQueryClient()

afterEach(() => {
  cleanup()
  client.clear()
  client = makeQueryClient()
  globalThis.fetch = originalFetch
})

void test('CPT-103 : « il y a » se compte en jours, puis en semaines, mois et années', () => {
  assert.equal(lastUsedText(now, now, 'fr'), 'Aujourd’hui')
  assert.equal(lastUsedText(new Date(now.getTime() - 3 * day), now, 'fr'), 'Il y a 3 jours')
  assert.equal(lastUsedText(new Date(now.getTime() - 14 * day), now, 'fr'), 'Il y a 2 semaines')
  assert.equal(lastUsedText(new Date(now.getTime() - 65 * day), now, 'fr'), 'Il y a 2 mois')
  assert.equal(lastUsedText(new Date(now.getTime() - 3 * day), now, 'en'), '3 days ago')
})

void test('CPT-103 : la réponse du site lue sans jeton ; une ligne étrange est laissée de côté', () => {
  const read = devicesFrom(sessions(['s1', 's2']))
  assert.equal(read.length, 2)
  assert.equal('token' in (read[1] ?? {}), false)
  assert.deepEqual(devicesFrom({ sessions: [{ id: '' }, null] }), [])
  assert.deepEqual(devicesFrom('x'), [])
})

void test(
  'CPT-103 : « Sessions ouvertes » : cet appareil d’abord, les autres avec leur dernière fois et « Fermer »',
  { timeout: 8000 },
  async () => {
    fakeSite()
    render(
      <AccountDevices client={client} locale="fr" now={() => now} navigate={() => assert.fail()} />,
    )
    const list = await screen.findByRole('list', { name: t.devicesTitle })
    const rows = within(list).getAllByRole('listitem')
    assert.equal(rows.length, 3)
    assert.ok(within(only(rows, 0)).getByText(t.thisDevice))
    assert.equal(within(only(rows, 0)).queryByRole('button') === null, true)
    assert.ok(within(only(rows, 1)).getByText('iPhone · app Atelier'))
    assert.ok(within(only(rows, 1)).getByText('Il y a 3 jours'))
    assert.ok(within(only(rows, 2)).getByText(t.unknownDevice))
    assert.ok(within(only(rows, 2)).getByText('Il y a 2 semaines'))
    assert.equal(screen.queryByText('jamais montré') === null, true)
  },
)

void test(
  'CPT-104 : « Fermer » ferme la session, qui quitte la liste quand le site l’a fermée (jamais avant)',
  { timeout: 8000 },
  async () => {
    const site = fakeSite()
    render(
      <AccountDevices client={client} locale="fr" now={() => now} navigate={() => assert.fail()} />,
    )
    await screen.findByText('iPhone · app Atelier')
    const buttons = screen.getAllByRole('button', { name: t.closeSession })
    fireEvent.click(only(buttons, 0))
    // Pas d’affichage optimiste : la ligne est encore là pendant la demande.
    assert.ok(screen.getByText('iPhone · app Atelier'))
    await waitFor(() => {
      assert.equal(screen.queryByText('iPhone · app Atelier') === null, true)
    })
    assert.deepEqual(site.closed, [{ id: 's2' }])
  },
)

void test(
  'CPT-104 : la session fermée était celle-ci : retour à la connexion',
  { timeout: 8000 },
  async () => {
    fakeSite({ closeCurrent: true })
    const went: string[] = []
    render(
      <AccountDevices
        client={client}
        locale="fr"
        now={() => now}
        navigate={(url) => went.push(url)}
      />,
    )
    await screen.findByText('iPhone · app Atelier')
    fireEvent.click(only(screen.getAllByRole('button', { name: t.closeSession }), 0))
    await waitFor(() => {
      assert.equal(went.length, 1)
    })
    assert.match(went[0] ?? '', /connexion|sign-in/)
  },
)

void test('la liste illisible n’est pas montrée : les boutons de Connexion restent seuls', async () => {
  globalThis.fetch = () => Promise.resolve(new Response('{}', { status: 503 }))
  const { container } = render(<AccountDevices client={client} locale="fr" now={() => now} />)
  await waitFor(() => {
    assert.equal(client.getQueryState(['accounts', 'devices'])?.status, 'error')
  })
  assert.equal(container.innerHTML, '')
})

void test('une fermeture qui échoue le dit, et la session reste dans la liste', async () => {
  globalThis.fetch = (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    return Promise.resolve(
      url.endsWith('/account/devices')
        ? Response.json(sessions(['s1', 's2']))
        : new Response('{}', { status: 503 }),
    )
  }
  render(
    <AccountDevices client={client} locale="fr" now={() => now} navigate={() => assert.fail()} />,
  )
  await screen.findByText('iPhone · app Atelier')
  fireEvent.click(only(screen.getAllByRole('button', { name: t.closeSession }), 0))
  assert.ok(await screen.findByText(t.devicesError))
  assert.ok(screen.getByText('iPhone · app Atelier'))
})

// ---- Passkeys (K4b; CPT-101, CPT-103, CPT-104; Site-Compte-mobile, états « code » et « supprimer »).

const passkeyRows = () => ({
  passkeys: [
    {
      id: 'pk1',
      name: 'iPhone de Camille',
      createdAt: '2026-12-29T10:00:00.000Z',
      lastUsedAt: now.toISOString(),
      publicKey: 'jamais montrée',
    },
    { id: 'pk2', name: 'Mac', createdAt: '2027-01-02T10:00:00.000Z', lastUsedAt: null },
  ],
})

/** A device that can make a passkey; its sheet closed by the person (NotAllowedError). */
function passkeyDevice() {
  const saved = {
    pkc: Reflect.get(globalThis, 'PublicKeyCredential'),
    credentials: navigator.credentials,
  }
  const FakeCredential = Object.assign(
    function PublicKeyCredential() {
      return undefined
    },
    {
      isUserVerifyingPlatformAuthenticatorAvailable: () => Promise.resolve(true),
      isConditionalMediationAvailable: () => Promise.resolve(false),
    },
  )
  Reflect.set(globalThis, 'PublicKeyCredential', FakeCredential)
  Reflect.set(window, 'PublicKeyCredential', FakeCredential)
  Object.defineProperty(navigator, 'credentials', {
    configurable: true,
    value: { create: () => Promise.reject(new DOMException('closed', 'NotAllowedError')) },
  })
  return () => {
    Reflect.set(globalThis, 'PublicKeyCredential', saved.pkc)
    Reflect.set(window, 'PublicKeyCredential', saved.pkc)
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: saved.credentials,
    })
  }
}

/** The site as « Passkeys » calls it: the list, removals, the code, the sheet's options. */
function passkeySite(options: { recent?: boolean; code?: string } = {}) {
  const calls: { url: string; body: unknown }[] = []
  let left = ['pk1', 'pk2']
  globalThis.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ url, body })
    if (url.endsWith('/account/passkeys'))
      return Promise.resolve(
        Response.json({
          passkeys: passkeyRows().passkeys.filter((row) => left.includes(row.id)),
        }),
      )
    if (url.endsWith('/passkey/delete-passkey')) {
      left = left.filter((id) => id !== Reflect.get(Object(body), 'id'))
      return Promise.resolve(Response.json({ status: true }))
    }
    if (url.endsWith('/account/passkeys/code'))
      return Promise.resolve(Response.json({ needed: options.recent !== true }))
    if (url.endsWith('/account/passkeys/confirm'))
      return Promise.resolve(
        Reflect.get(Object(body), 'code') === (options.code ?? '123456')
          ? Response.json({ status: true })
          : Response.json({ code: 'WRONG_CODE' }, { status: 403 }),
      )
    if (url.endsWith('/passkey/generate-register-options'))
      return Promise.resolve(
        Response.json({
          challenge: 'Y2hhbGxlbmdl',
          rp: { name: 'Site', id: 'localhost' },
          user: { id: 'dXNlcg', name: 'camille@exemple.fr', displayName: 'camille@exemple.fr' },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        }),
      )
    return Promise.resolve(new Response('{}', { status: 404 }))
  }
  return calls
}

void test('CPT-103 : la réponse des passkeys lue sans clé ; le nom manquant devient « Passkey »', () => {
  const read = passkeysFrom(passkeyRows())
  assert.equal(read.length, 2)
  assert.equal('publicKey' in (read[0] ?? {}), false)
  assert.deepEqual(
    passkeysFrom({ passkeys: [{ id: 'x', name: ' ' }, { id: '' }, null] }).map((row) => row.name),
    ['Passkey'],
  )
  assert.equal(passkeyDeviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)'), 'face')
  assert.equal(passkeyDeviceOf('Mozilla/5.0 (Macintosh; Intel Mac OS X)'), 'touch')
  assert.equal(passkeyDeviceOf('Mozilla/5.0 (Linux; Android 15)'), 'fingerprint')
})

void test(
  'CPT-103, CPT-104 : « Passkeys » : ajoutée le, utilisée ; « Supprimer » demande confirmation, puis la liste est relue',
  { timeout: 8000 },
  async () => {
    const restore = passkeyDevice()
    try {
      const calls = passkeySite()
      render(
        <AccountPasskeys client={client} locale="fr" email="camille@exemple.fr" now={() => now} />,
      )
      const list = await screen.findByRole('list', { name: t.passkeysTitle })
      const rows = within(list).getAllByRole('listitem')
      assert.equal(rows.length, 2)
      assert.ok(within(only(rows, 0)).getByText('Ajoutée le 29 déc. 2026 · utilisée aujourd’hui'))
      assert.ok(within(only(rows, 1)).getByText('Ajoutée le 2 janv. 2027'))
      fireEvent.click(within(only(rows, 0)).getByRole('button', { name: t.removePasskey }))
      const confirm = await screen.findByRole('alertdialog')
      assert.ok(within(confirm).getByText('Supprimer la passkey « iPhone de Camille » ?'))
      // Nothing leaves before the confirmation (CPT-104).
      assert.equal(
        calls.some((call) => call.url.endsWith('/delete-passkey')),
        false,
      )
      fireEvent.click(within(confirm).getByRole('button', { name: t.removePasskey }))
      // The confirmation closes and the row leaves once the site has answered.
      await waitFor(() => {
        assert.equal(document.querySelector('[data-slot="account-passkey-confirm"]') === null, true)
        assert.equal(screen.getAllByRole('listitem').length, 1)
      })
      assert.deepEqual(calls.find((call) => call.url.endsWith('/delete-passkey'))?.body, {
        id: 'pk1',
      })
    } finally {
      restore()
    }
  },
)

void test(
  'CPT-101 : une connexion ancienne : « Ajouter une passkey » demande le code, un mauvais code le dit, le bon ouvre la feuille',
  { timeout: 8000 },
  async () => {
    const restore = passkeyDevice()
    try {
      const calls = passkeySite()
      render(
        <AccountPasskeys client={client} locale="fr" email="camille@exemple.fr" now={() => now} />,
      )
      fireEvent.click(await screen.findByRole('button', { name: t.addPasskey }))
      const code = await screen.findByLabelText(t.passkeyCode)
      assert.ok(screen.getByText(t.passkeyCodeText('camille@exemple.fr', 'votre appareil')))
      fireEvent.change(code, { target: { value: '000000' } })
      fireEvent.click(screen.getByRole('button', { name: t.passkeyCodeSubmit }))
      assert.ok(await screen.findByText(t.passkeyWrongCode))
      fireEvent.change(screen.getByLabelText(t.passkeyCode), { target: { value: '123456' } })
      fireEvent.click(screen.getByRole('button', { name: t.passkeyCodeSubmit }))
      // The sheet opened, then closed by the person: nothing more is said, « Ajouter » is back.
      assert.ok(await screen.findByRole('button', { name: t.addPasskey }))
      assert.equal(screen.queryByText(t.passkeyFailed) === null, true)
      const asked = calls.map((call) => call.url.replace(/^.*\/api\/auth\//, ''))
      assert.deepEqual(
        asked.filter((url) => url !== 'account/passkeys'),
        [
          'account/passkeys/code',
          'account/passkeys/confirm',
          'account/passkeys/confirm',
          'passkey/generate-register-options',
        ],
      )
    } finally {
      restore()
    }
  },
)

void test(
  'CPT-101 : connectée à l’instant, la feuille s’ouvre sans code ; sans appareil, pas de bouton',
  { timeout: 8000 },
  async () => {
    const restore = passkeyDevice()
    try {
      const calls = passkeySite({ recent: true })
      render(
        <AccountPasskeys client={client} locale="fr" email="camille@exemple.fr" now={() => now} />,
      )
      fireEvent.click(await screen.findByRole('button', { name: t.addPasskey }))
      await waitFor(() => {
        assert.ok(calls.some((call) => call.url.endsWith('/generate-register-options')))
      })
      assert.equal(screen.queryByLabelText(t.passkeyCode) === null, true)
    } finally {
      restore()
    }
    cleanup()
    passkeySite()
    render(
      <AccountPasskeys
        client={makeQueryClient()}
        locale="fr"
        email="camille@exemple.fr"
        now={() => now}
      />,
    )
    await screen.findByRole('list', { name: t.passkeysTitle })
    assert.equal(screen.queryByRole('button', { name: t.addPasskey }) === null, true)
  },
)

void test(
  'CPT-098 : après une connexion, la question une fois par navigateur ; « Pas maintenant » ne dit rien de plus',
  { timeout: 8000 },
  async () => {
    const restore = passkeyDevice()
    const p = accountMessages.fr.passkeys
    try {
      window.localStorage.removeItem(PASSKEY_OFFER_ASKED)
      render(<PasskeyOffer locale="fr" />)
      const title = await screen.findByRole('heading', { name: p.offerTitle(p.way.other) })
      assert.ok(title)
      fireEvent.click(screen.getByRole('button', { name: p.decline }))
      await waitFor(() => {
        assert.equal(screen.queryByRole('heading') === null, true)
      })
      assert.equal(window.localStorage.getItem(PASSKEY_OFFER_ASKED), '1')
      cleanup()
      // Asked once on this browser: not again.
      render(<PasskeyOffer locale="fr" />)
      await new Promise((resolve) => setTimeout(resolve, 50))
      assert.equal(screen.queryByRole('heading') === null, true)
    } finally {
      window.localStorage.removeItem(PASSKEY_OFFER_ASKED)
      restore()
    }
  },
)

void test('CPT-099 : une passkey que le site ne connaît plus est refusée, et le navigateur prié de l’oublier', async () => {
  const restore = passkeyDevice()
  const forgotten: unknown[] = []
  const buffer = (text: string) => new TextEncoder().encode(text).buffer
  Reflect.set(
    window.PublicKeyCredential as object,
    'signalUnknownCredential',
    (options: unknown) => {
      forgotten.push(options)
      return Promise.resolve()
    },
  )
  Object.defineProperty(navigator, 'credentials', {
    configurable: true,
    value: {
      get: () =>
        Promise.resolve({
          id: 'Y3JlZA',
          rawId: buffer('cred'),
          type: 'public-key',
          authenticatorAttachment: 'platform',
          response: {
            clientDataJSON: buffer('{}'),
            authenticatorData: buffer('a'),
            signature: buffer('s'),
            userHandle: null,
          },
          getClientExtensionResults: () => ({}),
        }),
    },
  })
  globalThis.fetch = (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.endsWith('/generate-authenticate-options'))
      return Promise.resolve(Response.json({ challenge: 'Y2hhbGxlbmdl', rpId: 'localhost' }))
    return Promise.resolve(Response.json({ code: 'PASSKEY_NOT_FOUND' }, { status: 401 }))
  }
  try {
    assert.equal(await signInWithPasskey(false), 'refused')
    assert.deepEqual(forgotten, [{ rpId: 'localhost', credentialId: 'Y3JlZA' }])
  } finally {
    restore()
  }
})
