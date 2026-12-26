import assert from 'node:assert/strict'
import { forgiving } from '../src/modules/decks/application/catalogue-index'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { createFollowsRoutes, etagMatches } from '../src/modules/decks/adapters/http/follows-routes'
import {
  followsUseCases,
  type FollowedEdition,
  type FollowsStore,
} from '../src/modules/decks/application/follows'
import { editionAddress, parseEditionAddress } from '../src/modules/decks/domain/serving'

const ORIGIN = 'https://hub.example'
const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

/** The follows store in memory, with the (customer, edition) uniqueness of the Postgres one. */
function fixture() {
  const editions: FollowedEdition[] = []
  const follows: { customerId: number; editionId: number; at: Date }[] = []
  let time = new Date('2026-11-30T10:00:00Z')
  const store: FollowsStore = {
    edition: async (handle, deckId, code) =>
      editions.find((e) => e.handle === handle && e.deckId === deckId && e.edition === code) ??
      null,
    async add(customerId, editionId, at) {
      const found = follows.find((f) => f.customerId === customerId && f.editionId === editionId)
      if (found) return found.at
      follows.push({ customerId, editionId, at })
      return at
    },
    async remove(customerId, editionId) {
      const index = follows.findIndex(
        (f) => f.customerId === customerId && f.editionId === editionId,
      )
      if (index >= 0) follows.splice(index, 1)
    },
    has: async (customerId, editionId) =>
      follows.some((f) => f.customerId === customerId && f.editionId === editionId),
    list: async (customerId) =>
      follows
        .filter((f) => f.customerId === customerId)
        .flatMap((f) => {
          const edition = editions.find((e) => e.editionId === f.editionId)
          return edition ? [{ ...edition, followedAt: f.at }] : []
        }),
    async removeAll(customerId) {
      const decks = new Set<number>()
      for (let i = follows.length - 1; i >= 0; i--)
        if (follows[i]?.customerId === customerId) {
          const edition = editions.find((e) => e.editionId === follows[i]?.editionId)
          if (edition) decks.add(edition.deck)
          follows.splice(i, 1)
        }
      return [...decks]
    },
  }
  const add = (edition: Partial<FollowedEdition> & { deckId: string; edition: string }) => {
    const row: FollowedEdition = {
      editionId: editions.length + 1,
      deck: 7,
      handle: 'alice',
      deckStatus: 'approved',
      ownerId: 1,
      name: 'Verbes',
      icon: '📚',
      published: true,
      ...edition,
    }
    editions.push(row)
    return { row, address: editionAddress(ORIGIN, row.handle, row.deckId, row.edition) }
  }
  const upserts: number[] = []
  let failing = false
  const index = forgiving(
    {
      upsertDeck: async (deck) => {
        if (failing) throw new Error('index down')
        upserts.push(deck)
      },
    },
    () => undefined,
  )
  const api = followsUseCases({ store, origin: ORIGIN, hash: sha, now: () => time, index })
  return {
    api,
    add,
    follows,
    upserts,
    fail: () => {
      failing = true
    },
    tick: () => {
      time = new Date(time.getTime() + 60_000)
    },
  }
}

void test('follows: following twice keeps one follow, with its first date', async () => {
  const { api, add, follows, tick } = fixture()
  const { address } = add({ deckId: 'verbes', edition: 'fr' })
  const first = await api.follow(2, address)
  tick()
  const second = await api.follow(2, address)
  assert.notEqual(first, 'not_found')
  assert.deepEqual(second, first)
  assert.equal(follows.length, 1)
  const { follows: listed } = await api.list(2)
  assert.deepEqual(listed, [
    {
      address: 'https://hub.example/d/alice/verbes/fr/',
      handle: 'alice',
      deckId: 'verbes',
      edition: 'fr',
      name: 'Verbes',
      icon: '📚',
      state: 'available',
      followedAt: new Date('2026-11-30T10:00:00Z'),
    },
  ])
  assert.equal(await api.isFollowing(2, address), true)
  assert.equal(await api.isFollowing(3, address), false)
})

void test('follows: unfollowing what is not followed is fine; editions are separate', async () => {
  const { api, add } = fixture()
  const fr = add({ deckId: 'verbes', edition: 'fr' }).address
  const en = add({ deckId: 'verbes', edition: 'en' }).address
  await api.unfollow(2, fr)
  await api.unfollow(2, 'not an address')
  await api.unfollow(2, 'https://other.example/d/alice/verbes/fr/')
  await api.follow(2, fr)
  await api.follow(2, en)
  assert.deepEqual(
    (await api.list(2)).follows.map((f) => f.edition),
    ['en', 'fr'],
  )
  await api.unfollow(2, fr)
  await api.unfollow(2, fr)
  assert.deepEqual(
    (await api.list(2)).follows.map((f) => f.edition),
    ['en'],
  )
})

void test('follows: another host, an unknown edition or no version is not_found', async () => {
  const { api, add } = fixture()
  add({ deckId: 'verbes', edition: 'fr' })
  add({ deckId: 'vide', edition: 'fr', published: false })
  for (const address of [
    'https://other.example/d/alice/verbes/fr/',
    'http://hub.example/d/alice/verbes/fr/',
    'https://hub.example/d/alice/verbes/de/',
    'https://hub.example/d/alice/vide/fr/',
    'https://hub.example/d/alice/verbes/',
    42,
    null,
  ])
    assert.equal(await api.follow(2, address), 'not_found', String(address))
  // Scheme and host in capitals, final slash missing: the same edition.
  const found = await api.follow(2, 'HTTPS://HUB.EXAMPLE/d/alice/verbes/fr')
  assert.notEqual(found, 'not_found')
  assert.equal(found !== 'not_found' && found.address, 'https://hub.example/d/alice/verbes/fr/')
})

void test('follows: a hidden deck is listed withdrawn, never removed', async () => {
  const { api, add } = fixture()
  const { row, address } = add({ deckId: 'verbes', edition: 'fr' })
  await api.follow(2, address)
  row.deckStatus = 'hidden'
  const { follows } = await api.list(2)
  assert.equal(follows.length, 1)
  assert.equal(follows[0]?.state, 'withdrawn')
  assert.equal(await api.follow(3, address), 'not_found')
  // Unfollowing a withdrawn deck still works.
  await api.unfollow(2, address)
  assert.deepEqual((await api.list(2)).follows, [])
})

void test('follows: a pending deck is followed by its author only', async () => {
  const { api, add } = fixture()
  const { row, address } = add({ deckId: 'brouillon', edition: 'fr', deckStatus: 'pending' })
  assert.equal(await api.follow(2, address), 'not_found')
  const own = await api.follow(1, address)
  assert.ok(own !== 'not_found')
  assert.equal(own.state, 'available')
  // Approved, then followed by someone else; the author loses the account: withdrawn for them.
  row.deckStatus = 'approved'
  assert.notEqual(await api.follow(2, address), 'not_found')
  row.deckStatus = 'pending'
  assert.equal((await api.list(1)).follows[0]?.state, 'available')
  assert.equal((await api.list(2)).follows[0]?.state, 'withdrawn')
})

void test('follows: the revision changes with the list and is stable otherwise', async () => {
  const { api, add } = fixture()
  const { row, address } = add({ deckId: 'verbes', edition: 'fr' })
  const other = add({ deckId: 'geo', edition: 'en', name: null, icon: null }).address
  const empty = (await api.list(2)).revision
  assert.match(empty, /^[0-9a-f]{32}$/)
  assert.equal((await api.list(2)).revision, empty)
  await api.follow(2, address)
  const one = (await api.list(2)).revision
  assert.notEqual(one, empty)
  assert.equal((await api.list(2)).revision, one)
  await api.follow(2, other)
  const two = await api.list(2)
  assert.notEqual(two.revision, one)
  // Sorted by address; a missing name falls back on the deck id.
  assert.deepEqual(
    two.follows.map((f) => [f.deckId, f.name, f.icon]),
    [
      ['geo', 'geo', null],
      ['verbes', 'Verbes', '📚'],
    ],
  )
  row.deckStatus = 'hidden'
  assert.notEqual((await api.list(2)).revision, two.revision)
  row.deckStatus = 'approved'
  assert.equal((await api.list(2)).revision, two.revision)
  await api.unfollow(2, other)
  assert.equal((await api.list(2)).revision, one)
  // Another account's list does not change this one.
  await api.follow(3, other)
  assert.equal((await api.list(2)).revision, one)
})

void test('follows: removeAll deletes the account follows only', async () => {
  const { api, add } = fixture()
  const { address } = add({ deckId: 'verbes', edition: 'fr' })
  await api.follow(2, address)
  await api.follow(3, address)
  assert.deepEqual(await api.removeAll(2), [7])
  assert.deepEqual((await api.list(2)).follows, [])
  assert.equal((await api.list(3)).follows.length, 1)
})

void test('parseEditionAddress: round trip with editionAddress', () => {
  for (const [handle, deckId, edition] of [
    ['alice', 'verbs', 'en'],
    ['jean-paul', 'deck-avec-tirets', 'fr-x'],
    ['abc', 'a', 'pt-BR'],
    ['alice', 'verbs', 'é t'],
    ['alice', 'verbs', "it's (x)*"],
  ] as const) {
    const address = editionAddress(ORIGIN, handle, deckId, edition)
    assert.deepEqual(parseEditionAddress(ORIGIN, address), { handle, deckId, edition }, address)
    assert.deepEqual(parseEditionAddress(`${ORIGIN}/`, address), { handle, deckId, edition })
  }
  // A hub served below a path prefix.
  const prefixed = editionAddress('https://hub.example/hub', 'alice', 'verbs', 'en')
  assert.deepEqual(parseEditionAddress('https://hub.example/hub', prefixed), {
    handle: 'alice',
    deckId: 'verbs',
    edition: 'en',
  })
  // Normalised: scheme and host case, default port, missing final slash.
  for (const address of [
    'HTTPS://Hub.Example/d/alice/verbs/en/',
    'https://hub.example:443/d/alice/verbs/en/',
    'https://hub.example/d/alice/verbs/en',
  ])
    assert.deepEqual(
      parseEditionAddress(ORIGIN, address),
      { handle: 'alice', deckId: 'verbs', edition: 'en' },
      address,
    )
  assert.deepEqual(
    parseEditionAddress('http://localhost:3000', 'http://localhost:3000/d/abc/x/fr/'),
    {
      handle: 'abc',
      deckId: 'x',
      edition: 'fr',
    },
  )
})

void test('parseEditionAddress: refuses anything outside /d/<handle>/<deck>/<edition>/', () => {
  for (const address of [
    '',
    'not a url',
    'https://other.example/d/alice/verbs/en/',
    'http://hub.example/d/alice/verbs/en/',
    'https://hub.example:8443/d/alice/verbs/en/',
    'https://user:pw@hub.example/d/alice/verbs/en/',
    'https://hub.example/d/alice/verbs/en/?x=1',
    'https://hub.example/d/alice/verbs/en/?',
    'https://hub.example/d/alice/verbs/en/#top',
    'https://hub.example/d/alice/verbs/',
    'https://hub.example/d/alice/verbs/en/deck.json',
    'https://hub.example/d/alice/verbs/en/media/a.png',
    'https://hub.example/x/alice/verbs/en/',
    'https://hub.example/fr/d/alice/verbs/',
    'https://hub.example/d/Alice/verbs/en/',
    'https://hub.example/d/al/verbs/en/',
    'https://hub.example/d/alice/Verbs/en/',
    'https://hub.example/d/alice/verbs/a%2Fb/',
    'https://hub.example/d/alice/verbs/%E0%A4%A/',
    'https://hub.example/d/alice/verbs/%2E%2E/',
    `https://hub.example/d/alice/verbs/${'e'.repeat(101)}/`,
    `https://hub.example/d/alice/verbs/${'e'.repeat(3000)}/`,
    'https://hub.example//d/alice/verbs/en/',
  ])
    assert.equal(parseEditionAddress(ORIGIN, address), null, address)
  assert.equal(parseEditionAddress(ORIGIN, 42), null)
  assert.equal(parseEditionAddress('not an origin', 'https://hub.example/d/alice/verbs/en/'), null)
})

const TOKEN = `ena_${'a'.repeat(43)}`
function routes(customerId: number | null = 7) {
  const { api, add } = fixture()
  let calls = 0
  let clock = 0
  const built = createFollowsRoutes({
    clock: () => clock,
    hash: sha,
    service: async () => {
      calls++
      return {
        devices: {
          deviceIdentity: async (token: string) =>
            token === TOKEN && customerId !== null
              ? { customerId, deviceId: 1, name: 'Alice' }
              : null,
        },
        follows: api,
      }
    },
  })
  const request = (method: string, headers: Record<string, string> = {}, body?: string) =>
    new Request('https://hub.example/api/anki/follows', {
      method,
      headers: { Authorization: `Bearer ${TOKEN}`, ...headers },
      ...(body === undefined ? {} : { body }),
    })
  return {
    ...built,
    api,
    add,
    request,
    calls: () => calls,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

void test('follows API: the list, its ETag and 304, then 200 after a change', async () => {
  const r = routes()
  const { address } = r.add({ deckId: 'verbes', edition: 'fr' })
  await r.api.follow(7, address)
  const first = await r.listFollows(r.request('GET'))
  assert.equal(first.status, 200)
  assert.equal(first.headers.get('cache-control'), 'no-store')
  assert.equal(first.headers.get('set-cookie'), null)
  const json = (await first.json()) as { follows: unknown[]; revision: string }
  assert.deepEqual(json.follows, [
    {
      address: 'https://hub.example/d/alice/verbes/fr/',
      handle: 'alice',
      deck_id: 'verbes',
      edition: 'fr',
      name: 'Verbes',
      icon: '📚',
      state: 'available',
      followed_at: '2026-11-30T10:00:00Z',
    },
  ])
  assert.equal(first.headers.get('etag'), `"${json.revision}"`)
  for (const header of [
    `"${json.revision}"`,
    `W/"${json.revision}"`,
    `"x", "${json.revision}"`,
    '*',
  ]) {
    const cached = await r.listFollows(r.request('GET', { 'If-None-Match': header }))
    assert.equal(cached.status, 304, header)
    assert.equal(cached.headers.get('etag'), `"${json.revision}"`)
    assert.equal(await cached.text(), '')
  }
  assert.equal((await r.listFollows(r.request('GET', { 'If-None-Match': '"old"' }))).status, 200)
  await r.api.unfollow(7, address)
  const changed = await r.listFollows(r.request('GET', { 'If-None-Match': `"${json.revision}"` }))
  assert.equal(changed.status, 200)
  assert.deepEqual(((await changed.json()) as { follows: unknown[] }).follows, [])
})

void test('follows API: DELETE is idempotent; bodies are checked', async () => {
  const r = routes()
  const { address } = r.add({ deckId: 'verbes', edition: 'fr' })
  await r.api.follow(7, address)
  const body = JSON.stringify({ address })
  for (let i = 0; i < 2; i++) {
    const response = await r.deleteFollow(r.request('DELETE', {}, body))
    assert.equal(response.status, 204)
    assert.equal(response.headers.get('cache-control'), 'no-store')
  }
  assert.deepEqual((await r.api.list(7)).follows, [])
  // Another host or an unknown address: nothing to remove, 204 as well.
  for (const other of ['https://other.example/d/alice/verbes/fr/', 'https://hub.example/x'])
    assert.equal(
      (await r.deleteFollow(r.request('DELETE', {}, JSON.stringify({ address: other })))).status,
      204,
    )
  for (const bad of [
    '',
    'nope',
    '[]',
    '{}',
    JSON.stringify({ address: 42 }),
    JSON.stringify({ address: '' }),
    JSON.stringify({ address: 'x'.repeat(5000) }),
  ]) {
    const response = await r.deleteFollow(r.request('DELETE', {}, bad))
    assert.equal(response.status, 400, bad.slice(0, 40))
    assert.deepEqual(await response.json(), { error: 'invalid_request' })
  }
})

void test('follows API: 401 without a valid device token, before any service call', async () => {
  const r = routes()
  for (const authorization of ['', `Bearer enk_${'a'.repeat(43)}`, 'Bearer ena_short', 'Basic x']) {
    for (const response of [
      await r.listFollows(
        new Request('https://hub.example/api/anki/follows', {
          headers: authorization ? { Authorization: authorization } : {},
        }),
      ),
      await r.deleteFollow(
        new Request('https://hub.example/api/anki/follows', {
          method: 'DELETE',
          headers: authorization ? { Authorization: authorization } : {},
          body: '{"address":"x"}',
        }),
      ),
    ]) {
      assert.equal(response.status, 401)
      assert.deepEqual(await response.json(), { error: 'invalid_token' })
    }
  }
  assert.equal(r.calls(), 0)
  // A well-formed token the store does not know (revoked): 401 too.
  const revoked = routes(null)
  assert.equal((await revoked.listFollows(revoked.request('GET'))).status, 401)
})

void test('follows API: 60 requests per minute per token, then 429 with Retry-After', async () => {
  const r = routes()
  for (let i = 0; i < 60; i++) assert.equal((await r.listFollows(r.request('GET'))).status, 200)
  const limited = await r.listFollows(r.request('GET'))
  assert.equal(limited.status, 429)
  assert.ok(Number(limited.headers.get('retry-after')) > 0)
  assert.equal(
    (await r.deleteFollow(r.request('DELETE', {}, JSON.stringify({ address: 'x' })))).status,
    429,
  )
  r.advance(60_000)
  assert.equal((await r.listFollows(r.request('GET'))).status, 200)
})

void test('etagMatches: exact, weak, lists and *', () => {
  assert.equal(etagMatches(null, '"a"'), false)
  assert.equal(etagMatches('', '"a"'), false)
  assert.equal(etagMatches('"a"', '"a"'), true)
  assert.equal(etagMatches('W/"a"', '"a"'), true)
  assert.equal(etagMatches('"b",  "a"', '"a"'), true)
  assert.equal(etagMatches('*', '"a"'), true)
  assert.equal(etagMatches('a', '"a"'), false)
})

void test('follows: following and unfollowing rewrite the deck row, a failing index changes nothing', async () => {
  const { api, add, follows, upserts, fail } = fixture()
  const { address } = add({ deckId: 'verbes', edition: 'fr' })
  await api.follow(2, address)
  await api.unfollow(2, address)
  assert.deepEqual(upserts, [7, 7])
  fail()
  assert.notEqual(await api.follow(2, address), 'not_found')
  assert.equal(follows.length, 1)
  await api.unfollow(2, address)
  assert.equal(follows.length, 0)
})
