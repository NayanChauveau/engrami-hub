import './support/dom'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react/pure'
import type { FollowView } from '../src/modules/decks/application/follows'
import { deckMessages } from '../src/modules/decks/messages'
import { FollowsView } from '../src/modules/decks/ui/FollowsView'
import { AccountView } from '../src/modules/accounts/site/AccountView'
import { authorSpacePath, devicesPath, followsPath } from '../src/modules/decks/paths'

afterEach(cleanup)
const t = deckMessages.fr.follows
const follow = (over: Partial<FollowView> = {}): FollowView => ({
  address: 'https://hub.test/d/alice/verbes/fr/',
  handle: 'alice',
  deckId: 'verbes',
  edition: 'fr',
  name: 'Verbes irréguliers',
  icon: '📘',
  state: 'available',
  followedAt: new Date('2026-11-27T10:00:00Z'),
  ...over,
})

void test('followed decks: empty state leads to the catalogue', () => {
  render(<FollowsView locale="fr" follows={[]} unfollow={async () => ({ ok: true })} />)
  assert.ok(screen.getByRole('heading', { level: 1, name: t.listTitle }))
  assert.ok(screen.getByText(/aucun deck/))
  assert.equal(screen.getByRole('link', { name: t.browse }).getAttribute('href'), '/fr/decks')
})

void test('followed decks: icon, name, edition, author, withdrawn badge, then unfollow', async () => {
  const removed: string[] = []
  render(
    <FollowsView
      locale="fr"
      follows={[
        follow(),
        follow({
          address: 'https://hub.test/d/bob/geo/en/',
          handle: 'bob',
          deckId: 'geo',
          edition: 'en',
          name: 'Géographie',
          icon: null,
          state: 'withdrawn',
        }),
      ]}
      unfollow={async (address) => {
        removed.push(address)
        return { ok: true }
      }}
    />,
  )
  const verbes = screen.getByTestId('follow-verbes-fr')
  assert.ok(within(verbes).getByText('📘'))
  assert.equal(
    within(verbes).getByRole('link', { name: 'Verbes irréguliers' }).getAttribute('href'),
    '/fr/d/alice/verbes?edition=fr',
  )
  const text = verbes.textContent.replace(/\s/g, ' ')
  for (const part of ['Français', 'par alice', 'Suivi depuis le'])
    assert.ok(text.includes(part), `${part} in « ${text} »`)
  assert.equal(within(verbes).queryByText(t.withdrawn), null)
  const geo = screen.getByTestId('follow-geo-en')
  assert.ok(within(geo).getByText(t.withdrawn))
  assert.ok(within(geo).getByText(t.withdrawnHint))
  assert.equal(within(geo).queryByRole('link'), null, 'a withdrawn deck has no page')
  assert.ok(within(geo).getByText('G'), 'the initial instead of an icon')
  const button = within(geo).getByRole('button', { name: 'Ne plus suivre Géographie (anglais)' })
  await act(async () => {
    fireEvent.click(button)
    await Promise.resolve()
  })
  assert.equal(screen.queryByTestId('follow-geo-en'), null)
  assert.deepEqual(removed, ['https://hub.test/d/bob/geo/en/'])
  assert.ok(screen.getByTestId('follow-verbes-fr'))
})

void test('followed decks: a failed unfollow keeps the row and says why (English)', async () => {
  render(
    <FollowsView
      locale="en"
      follows={[follow()]}
      unfollow={async () => ({ ok: false, error: 'maintenance' })}
    />,
  )
  const en = deckMessages.en.follows
  assert.ok(screen.getByRole('heading', { level: 1, name: en.listTitle }))
  fireEvent.click(screen.getByRole('button', { name: 'Unfollow Verbes irréguliers (French)' }))
  assert.match((await screen.findByRole('alert')).textContent, /maintenance/i)
  assert.ok(screen.getByTestId('follow-verbes-fr'))
})

void test('the account page shows the followed decks and connected devices links', () => {
  // The links themselves come from the decks extension (account-deletion.ts, checked end to end
  // in tests/e2e/follows.spec.ts); here, how the account page draws them.
  for (const locale of ['fr', 'en'] as const) {
    const m = deckMessages[locale]
    const links = [
      { href: authorSpacePath(locale), label: m.space.title },
      { href: followsPath(locale), label: m.follows.listTitle },
      { href: devicesPath(locale), label: m.devices.listTitle },
    ]
    const view = render(
      <AccountView
        locale={locale}
        email="a@example.test"
        contact="bonjour@example.test"
        links={links}
      />,
    )
    assert.equal(
      screen.getByRole('link', { name: m.follows.listTitle }).getAttribute('href'),
      `/${locale}/compte/suivis`,
    )
    assert.ok(screen.getByRole('link', { name: m.devices.listTitle }))
    view.unmount()
  }
})
