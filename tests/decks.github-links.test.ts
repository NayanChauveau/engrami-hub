import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fakeGitHub } from '../src/modules/decks/adapters/github/fake'
import { githubLinksUseCases, splitLinkState } from '../src/modules/decks/application/github-links'
import { DecksError } from '../src/modules/decks/domain/errors'
import { inMemoryGithubLinks } from './support/in-memory-github-links'

// Linking a deck to its repository: the state's single use and expiry, the customer it is bound
// to, the repositories offered (admin only), one linked at once, several picked later.

const AUTHOR = 7
const OTHER = 8
const DECK = 42
const T0 = new Date('2026-12-28T10:00:00Z')
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000)
const repo = (id: number, name: string, admin = true, installation = 99) => ({
  id,
  owner: 'ada',
  name,
  ownerId: 1000,
  defaultBranch: 'main',
  private: false,
  admin,
  installation,
})

function setup() {
  const store = inMemoryGithubLinks()
  const github = fakeGitHub()
  let now = T0
  const links = githubLinksUseCases({
    store,
    github,
    owner: async (deck) => (deck === DECK ? AUTHOR : null),
    now: () => now,
  })
  return {
    store,
    github,
    links,
    at: (date: Date) => {
      now = date
    },
  }
}

const rejects = (promise: Promise<unknown>) =>
  assert.rejects(promise, (error) => error instanceof DecksError && error.code === 'not_found')

void test('start sends the author to GitHub with a fresh state; the oauth path uses the authorization page', async () => {
  const { links } = setup()
  assert.match(await links.start(AUTHOR, DECK), /installations\/new\?state=state-1$/)
  assert.match(await links.start(AUTHOR, DECK, 'oauth'), /login\/oauth\/authorize\?state=state-2$/)
})

void test('start puts the page’s language before the token; splitLinkState reads both back', async () => {
  const { links } = setup()
  assert.match(
    await links.start(AUTHOR, DECK, 'install', 'fr'),
    /installations\/new\?state=fr\.state-1$/,
  )
  assert.deepEqual(splitLinkState('fr.state-1'), { locale: 'fr', token: 'state-1' })
  // A state made before the language travelled in it: the token alone.
  assert.deepEqual(splitLinkState('state-1'), { locale: null, token: 'state-1' })
})

void test("start is refused to anyone but the deck's author", async () => {
  const { links, store } = setup()
  await rejects(links.start(OTHER, DECK))
  await rejects(links.start(AUTHOR, 999))
  assert.equal(store.states.size, 0)
})

void test('one administrator repository: linked at once, and only the link is kept', async () => {
  const { links, github, store } = setup()
  github.set({ repositories: { ok: true, repositories: [repo(1, 'capitales')] } })
  const state = await links.start(AUTHOR, DECK).then((url) => url.split('state=')[1] ?? '')
  const result = await links.callback(AUTHOR, { code: 'c', installation: 99, state })
  assert.deepEqual(result, {
    linked: {
      deck: DECK,
      installation: 99,
      repositoryId: 1,
      owner: 'ada',
      name: 'capitales',
      ownerId: 1000,
      defaultBranch: 'main',
      private: false,
      broken: null,
    },
  })
  assert.equal((await store.forDeck(DECK))?.repositoryId, 1)
})

void test('the link records the owner id, default branch and privacy GitHub gave, on a direct link and on a pick', async () => {
  const { links, github, store } = setup()
  const detailed = (id: number, name: string) => ({
    ...repo(id, name),
    ownerId: 31337,
    defaultBranch: 'trunk',
    private: true,
  })
  github.set({ repositories: { ok: true, repositories: [detailed(1, 'a')] } })
  const first = (await links.start(AUTHOR, DECK)).split('state=')[1] ?? ''
  await links.callback(AUTHOR, { code: 'c', installation: 99, state: first })
  assert.deepEqual(
    [await store.forDeck(DECK)].map((one) => [one?.ownerId, one?.defaultBranch, one?.private]),
    [[31337, 'trunk', true]],
  )
  github.set({ repositories: { ok: true, repositories: [detailed(1, 'a'), detailed(2, 'b')] } })
  const second = (await links.start(AUTHOR, DECK)).split('state=')[1] ?? ''
  const result = await links.callback(AUTHOR, { code: 'c', installation: 99, state: second })
  assert.ok('pick' in result)
  assert.ok(result.pick.repositories.every((one) => one.ownerId === 31337 && one.private))
  const picked = await links.pick(AUTHOR, DECK, 2, second)
  assert.ok('linked' in picked)
  assert.deepEqual(
    [await store.forDeck(DECK)].map((one) => [one?.name, one?.ownerId, one?.defaultBranch]),
    [['b', 31337, 'trunk']],
  )
})

void test('only repositories where the author is administrator are offered', async () => {
  const { links, github } = setup()
  github.set({
    repositories: {
      ok: true,
      repositories: [repo(1, 'a'), repo(2, 'b', false), repo(3, 'c')],
    },
  })
  const state = (await links.start(AUTHOR, DECK)).split('state=')[1] ?? ''
  const result = await links.callback(AUTHOR, { code: 'c', installation: 99, state })
  assert.ok('pick' in result)
  assert.deepEqual(
    result.pick.repositories.map((one) => one.id),
    [1, 3],
  )
})

void test('no administrator repository: nothing is linked', async () => {
  const { links, github, store } = setup()
  github.set({ repositories: { ok: true, repositories: [repo(2, 'b', false)] } })
  const state = (await links.start(AUTHOR, DECK)).split('state=')[1] ?? ''
  assert.deepEqual(await links.callback(AUTHOR, { code: 'c', installation: 99, state }), {
    error: 'no_admin_repository',
    deck: DECK,
  })
  assert.equal(await store.forDeck(DECK), null)
})

void test("GitHub's refusals come back as they are, and nothing is linked", async () => {
  for (const error of ['denied', 'unavailable'] as const) {
    const { links, github, store } = setup()
    github.set({ repositories: { ok: false, error } })
    const state = (await links.start(AUTHOR, DECK)).split('state=')[1] ?? ''
    assert.deepEqual(await links.callback(AUTHOR, { code: 'c', installation: 99, state }), {
      error,
      deck: DECK,
    })
    assert.equal(await store.forDeck(DECK), null)
  }
})

void test('the state is single use', async () => {
  const { links, github } = setup()
  github.set({ repositories: { ok: true, repositories: [repo(1, 'a')] } })
  const state = (await links.start(AUTHOR, DECK)).split('state=')[1] ?? ''
  assert.ok('linked' in (await links.callback(AUTHOR, { code: 'c', installation: 99, state })))
  assert.deepEqual(await links.callback(AUTHOR, { code: 'c', installation: 99, state }), {
    error: 'state',
    deck: null,
  })
})

void test('the state expires after 10 minutes', async () => {
  const { links, github, at } = setup()
  github.set({ repositories: { ok: true, repositories: [repo(1, 'a')] } })
  const state = (await links.start(AUTHOR, DECK)).split('state=')[1] ?? ''
  at(minutes(10))
  assert.deepEqual(await links.callback(AUTHOR, { code: 'c', installation: 99, state }), {
    error: 'state',
    deck: null,
  })
  const fresh = (await links.start(AUTHOR, DECK)).split('state=')[1] ?? ''
  at(minutes(19))
  assert.ok(
    'linked' in (await links.callback(AUTHOR, { code: 'c', installation: 99, state: fresh })),
  )
})

void test("another customer's state, or an unknown one, is refused and not used up", async () => {
  const { links, github } = setup()
  github.set({ repositories: { ok: true, repositories: [repo(1, 'a')] } })
  const state = (await links.start(AUTHOR, DECK)).split('state=')[1] ?? ''
  assert.deepEqual(await links.callback(OTHER, { code: 'c', installation: 99, state }), {
    error: 'state',
    deck: null,
  })
  assert.deepEqual(await links.callback(AUTHOR, { code: 'c', installation: 99, state: 'nope' }), {
    error: 'state',
    deck: null,
  })
  assert.ok('linked' in (await links.callback(AUTHOR, { code: 'c', installation: 99, state })))
})

void test('authorization only (no installation id): one admin repository across installations is linked, with its own installation', async () => {
  const { links, github } = setup()
  github.set({
    repositories: {
      ok: true,
      repositories: [repo(1, 'a', false, 5), repo(2, 'b', true, 100)],
    },
  })
  const state = (await links.start(AUTHOR, DECK, 'oauth')).split('state=')[1] ?? ''
  const result = await links.callback(AUTHOR, { code: 'c', installation: null, state })
  assert.ok('linked' in result)
  assert.equal(result.linked.installation, 100)
  assert.equal(result.linked.repositoryId, 2)
})

void test('authorization only with two installations: the picker, and the pick records the chosen installation', async () => {
  const { links, github, store } = setup()
  github.set({
    repositories: {
      ok: true,
      repositories: [repo(1, 'a', true, 5), repo(2, 'b', true, 100)],
    },
  })
  const state = (await links.start(AUTHOR, DECK, 'oauth')).split('state=')[1] ?? ''
  const result = await links.callback(AUTHOR, { code: 'c', installation: null, state })
  assert.ok('pick' in result)
  assert.deepEqual(
    result.pick.repositories.map((one) => one.installation),
    [5, 100],
  )
  const picked = await links.pick(AUTHOR, DECK, 2, state)
  assert.ok('linked' in picked)
  assert.equal((await store.forDeck(DECK))?.installation, 100)
})

void test('a forged installation id is refused, and nothing is linked', async () => {
  const { links, github, store } = setup()
  github.set({ repositories: { ok: true, repositories: [repo(1, 'a', true, 99)] } })
  const state = (await links.start(AUTHOR, DECK)).split('state=')[1] ?? ''
  assert.deepEqual(await links.callback(AUTHOR, { code: 'c', installation: 4242, state }), {
    error: 'denied',
    deck: DECK,
  })
  assert.equal(await store.forDeck(DECK), null)
})

void test('several repositories: the list waits on the state, the pick links one, once', async () => {
  const { links, github, store } = setup()
  github.set({ repositories: { ok: true, repositories: [repo(1, 'a'), repo(3, 'c')] } })
  const state = (await links.start(AUTHOR, DECK)).split('state=')[1] ?? ''
  await links.callback(AUTHOR, { code: 'c', installation: 99, state })
  assert.equal(await store.forDeck(DECK), null)
  assert.deepEqual(
    (await links.pending(AUTHOR, state))?.repositories.map((one) => one.name),
    ['a', 'c'],
  )
  assert.equal(await links.pending(OTHER, state), null)
  const picked = await links.pick(AUTHOR, DECK, 3, state)
  assert.ok('linked' in picked)
  assert.equal(picked.linked.name, 'c')
  assert.equal(picked.linked.installation, 99)
  assert.equal((await store.forDeck(DECK))?.repositoryId, 3)
  assert.deepEqual(await links.pick(AUTHOR, DECK, 1, state), { error: 'state' })
  assert.equal(await links.pending(AUTHOR, state), null)
})

void test('pick refuses a repository that was not listed, another customer, another deck, an expired state', async () => {
  const { links, github, store, at } = setup()
  github.set({ repositories: { ok: true, repositories: [repo(1, 'a'), repo(3, 'c')] } })
  const run = async () => {
    const state = (await links.start(AUTHOR, DECK)).split('state=')[1] ?? ''
    await links.callback(AUTHOR, { code: 'c', installation: 99, state })
    return state
  }
  assert.deepEqual(await links.pick(AUTHOR, DECK, 2, await run()), { error: 'repository' })
  assert.deepEqual(await links.pick(OTHER, DECK, 1, await run()), { error: 'state' })
  assert.deepEqual(await links.pick(AUTHOR, 999, 1, await run()), { error: 'state' })
  const late = await run()
  at(minutes(11))
  assert.deepEqual(await links.pick(AUTHOR, DECK, 1, late), { error: 'state' })
  assert.equal(await store.forDeck(DECK), null)
})

void test('a state that no callback used cannot be picked from', async () => {
  const { links, store } = setup()
  const state = (await links.start(AUTHOR, DECK)).split('state=')[1] ?? ''
  await store.keepRepositories(state, [
    {
      id: 1,
      owner: 'ada',
      name: 'a',
      ownerId: 1000,
      defaultBranch: 'main',
      private: false,
      installation: 99,
    },
  ])
  assert.deepEqual(await links.pick(AUTHOR, DECK, 1, state), { error: 'state' })
})

void test('unlink deletes the link, for the author only', async () => {
  const { links, github, store } = setup()
  github.set({ repositories: { ok: true, repositories: [repo(1, 'a')] } })
  const state = (await links.start(AUTHOR, DECK)).split('state=')[1] ?? ''
  await links.callback(AUTHOR, { code: 'c', installation: 99, state })
  await rejects(links.unlink(OTHER, DECK))
  assert.ok(await store.forDeck(DECK))
  await links.unlink(AUTHOR, DECK)
  assert.equal(await store.forDeck(DECK), null)
})

void test('linking again replaces a broken link', async () => {
  const { links, github, store } = setup()
  github.set({ repositories: { ok: true, repositories: [repo(1, 'a')] } })
  const first = (await links.start(AUTHOR, DECK)).split('state=')[1] ?? ''
  await links.callback(AUTHOR, { code: 'c', installation: 99, state: first })
  await store.markBroken(DECK, 'uninstalled')
  assert.equal((await store.forDeck(DECK))?.broken, 'uninstalled')
  github.set({ repositories: { ok: true, repositories: [repo(5, 'b', true, 100)] } })
  const second = (await links.start(AUTHOR, DECK)).split('state=')[1] ?? ''
  await links.callback(AUTHOR, { code: 'c', installation: 100, state: second })
  const link = await store.forDeck(DECK)
  assert.equal(link?.broken, null)
  assert.equal(link.repositoryId, 5)
})
