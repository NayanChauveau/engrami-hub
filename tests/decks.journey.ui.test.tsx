import './support/dom'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react/pure'
import { catalogueMessages } from '../src/modules/decks/catalogue-messages'
import { deckMessages } from '../src/modules/decks/messages'
import { AuthorizeDeviceView } from '../src/modules/decks/ui/AuthorizeDeviceView'
import { FollowButton } from '../src/modules/decks/ui/FollowButton'
import { journeyEvent, trackJourney } from '../src/modules/decks/ui/journey'
import { NewDeckForm } from '../src/modules/decks/ui/NewDeckForm'
import { HomePage } from '../src/site/HomePage'

// The visitor's journey as Umami events (src/modules/decks/ui/journey.ts): a stub tracker on the
// window records what the page would send; nothing leaves the test.

type Payload = Record<string, unknown>
const PAGE = { website: 'w', url: '/fr/d/alice/verbes', referrer: 'https://search.test/' }

function stubTracker() {
  const sent: Payload[] = []
  const tracker = {
    track: (payload: (props: Payload) => Payload) => {
      sent.push(payload(PAGE))
    },
  }
  Reflect.set(window, 'umami', tracker)
  return sent
}

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'umami')
})

void test('journey: one bare name per step, without any property', () => {
  assert.deepEqual(Object.values(journeyEvent), [
    'suivre-clic',
    'deck-suivi',
    'extension-ouverte',
    'anki-connecte',
    'deck-cree',
  ])
  const sent = stubTracker()
  assert.equal(trackJourney(journeyEvent.followed), true)
  assert.deepEqual(sent, [{ ...PAGE, name: 'deck-suivi' }])
})

void test('journey: a private page sends the locale home, without referrer', () => {
  const sent = stubTracker()
  trackJourney(journeyEvent.ankiConnected, { privateLocale: 'en' })
  assert.deepEqual(sent, [{ website: 'w', url: '/en', referrer: '', name: 'anki-connecte' }])
})

void test('journey: no tracker (dev, tests, Do Not Track, blocker) or a failing one is silent', () => {
  assert.equal(trackJourney(journeyEvent.followed), false)
  assert.equal(trackJourney(journeyEvent.followed, {}, undefined), false)
  const failing = {
    umami: {
      track: () => {
        throw new Error('blocked')
      },
    },
  }
  assert.equal(trackJourney(journeyEvent.followed, {}, failing), false)
})

const t = catalogueMessages.fr.deck
const ADDRESS = 'https://hub.test/d/alice/verbes/fr/'

void test('follow: the click is marked, signed out or in', () => {
  const view = render(
    <FollowButton
      locale="fr"
      address={ADDRESS}
      status={{ kind: 'signed_out', signInHref: '/fr/compte/connexion' }}
    />,
  )
  const signIn = screen.getByRole('link', { name: t.followSignIn })
  assert.equal(signIn.getAttribute('data-umami-event'), 'suivre-clic')
  view.rerender(
    <FollowButton
      locale="fr"
      address={ADDRESS}
      status={{
        kind: 'signed_in',
        following: false,
        hasDevice: true,
        ankiConnected: async () => ({ ok: true, connected: true }),
        follow: async () => ({ ok: true }),
        unfollow: async () => ({ ok: true }),
      }}
    />,
  )
  assert.equal(
    screen.getByRole('button', { name: t.follow }).getAttribute('data-umami-event'),
    'suivre-clic',
  )
})

void test('follow: « deck-suivi » once the server confirms, never on a refusal or an unfollow', async () => {
  const sent = stubTracker()
  let answer: { ok: true } | { ok: false; error: 'signed_out' } = { ok: false, error: 'signed_out' }
  render(
    <FollowButton
      locale="fr"
      address={ADDRESS}
      status={{
        kind: 'signed_in',
        following: false,
        hasDevice: true,
        ankiConnected: async () => ({ ok: true, connected: true }),
        follow: async () => answer,
        unfollow: async () => ({ ok: true }),
      }}
    />,
  )
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.follow }))
    await Promise.resolve()
  })
  await waitFor(() => {
    assert.ok(screen.getByRole('button', { name: t.follow }))
  })
  assert.equal(sent.length, 0, 'refused: nothing sent')
  answer = { ok: true }
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t.follow }))
    await Promise.resolve()
  })
  await waitFor(() => {
    assert.deepEqual(sent, [{ ...PAGE, name: 'deck-suivi' }])
  })
  await act(async () => {
    fireEvent.click(await screen.findByRole('button', { name: t.unfollow }))
    await Promise.resolve()
  })
  await waitFor(() => {
    assert.ok(screen.getByRole('button', { name: t.follow }))
  })
  assert.equal(sent.length, 1, 'an unfollow sends nothing')
})

void test('follow on arrival: back from signing in, the automatic follow sends « deck-suivi » too', async () => {
  const sent = stubTracker()
  window.history.replaceState(null, '', '/fr/d/alice/verbes?edition=fr&suivre=1')
  render(
    <FollowButton
      locale="fr"
      address={ADDRESS}
      status={{
        kind: 'signed_in',
        following: false,
        hasDevice: false,
        followOnArrival: true,
        ankiConnected: async () => ({ ok: true, connected: false }),
        follow: async () => ({ ok: true }),
        unfollow: async () => ({ ok: true }),
      }}
    />,
  )
  await waitFor(() => {
    assert.deepEqual(sent, [{ ...PAGE, name: 'deck-suivi' }])
  })
  assert.ok(await screen.findByRole('button', { name: t.unfollow }))
})

void test('Anki authorization: « anki-connecte » on approval only, from the locale home', async () => {
  const devices = deckMessages.fr.devices
  const sent = stubTracker()
  const view = render(
    <AuthorizeDeviceView
      locale="fr"
      state="pending"
      code="KQRD-T422"
      deviceName="Anki · Mac"
      approve={async () => ({ ok: true, state: 'approved' })}
      deny={async () => ({ ok: true, state: 'denied' })}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: devices.deny }))
  assert.ok(await screen.findByText(devices.denied))
  assert.equal(sent.length, 0)
  view.unmount()
  render(
    <AuthorizeDeviceView
      locale="fr"
      state="pending"
      code="KQRD-T422"
      deviceName="Anki · Mac"
      approve={async () => ({ ok: true, state: 'approved' })}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: devices.approve }))
  assert.ok(await screen.findByText(devices.approved))
  assert.deepEqual(sent, [{ website: 'w', url: '/fr', referrer: '', name: 'anki-connecte' }])
})

void test('deck creation: « deck-cree » once created, from the locale home', async () => {
  const space = deckMessages.fr.space
  const sent = stubTracker()
  let answer: { ok: true; deckId: string; token: string } | { ok: false; error: 'deck_exists' } = {
    ok: false,
    error: 'deck_exists',
  }
  render(
    <NewDeckForm
      locale="fr"
      suggest={async () => []}
      create={async () => answer}
      onCreated={() => undefined}
    />,
  )
  fireEvent.change(screen.getByLabelText(space.deckIdLabel), { target: { value: 'verbs' } })
  fireEvent.change(screen.getByRole('combobox', { name: catalogueMessages.fr.tags.inputLabel }), {
    target: { value: 'langues, anglais' },
  })
  fireEvent.click(screen.getByRole('button', { name: space.newSubmit }))
  await waitFor(() => {
    assert.equal(screen.getByLabelText(space.deckIdLabel).getAttribute('aria-invalid'), 'true')
  })
  assert.equal(sent.length, 0, 'refused: nothing sent')
  answer = { ok: true, deckId: 'verbs', token: 'enk_x' }
  fireEvent.click(screen.getByRole('button', { name: space.newSubmit }))
  await waitFor(() => {
    assert.deepEqual(sent, [{ website: 'w', url: '/fr', referrer: '', name: 'deck-cree' }])
  })
})

void test('home: the add-on link is marked with the journey event', () => {
  render(<HomePage locale="fr" recent={null} addonUrl="https://addon.test/engrami" />)
  const link = document.querySelector('a[href="https://addon.test/engrami"]')
  assert.equal(link?.getAttribute('data-umami-event'), journeyEvent.addonOpened)
})
