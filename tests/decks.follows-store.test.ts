import assert from 'node:assert/strict'
import { test } from 'node:test'
import { payloadFollowsStore } from '../src/modules/decks/adapters/payload/follows-store'
import { fakeDrizzle } from './support/fake-drizzle'
import { present } from './support/present'

// What the follows store asks of the database, and how it reads its answers. The statements run
// for real in the database group; here a drizzle handle gives the rows and keeps the statements.

const AT = new Date('2026-12-28T12:00:00.000Z')

const editionRow = {
  edition_id: '8',
  deck: '4',
  handle: 'ada',
  deck_id: 'capitales',
  code: 'fr',
  deck_status: 'approved',
  owner_id: '7',
  name: 'Capitales',
  icon: '',
  published: true,
}

const edition = {
  editionId: 8,
  deck: 4,
  handle: 'ada',
  deckId: 'capitales',
  edition: 'fr',
  deckStatus: 'approved',
  ownerId: 7,
  name: 'Capitales',
  icon: null,
  published: true,
}

void test('an edition as stored: an unknown status is hidden, missing values are empty', async () => {
  const { payload, statements } = fakeDrizzle(
    [editionRow],
    [{ deck_status: 'odd', owner_id: null, published: 'yes' }],
    [],
  )
  const store = payloadFollowsStore(payload)
  assert.deepEqual(await store.edition('ada', 'capitales', 'fr'), edition)
  assert.deepEqual(await store.edition('ada', 'capitales', 'fr'), {
    editionId: 0,
    deck: 0,
    handle: '',
    deckId: '',
    edition: '',
    deckStatus: 'hidden',
    ownerId: null,
    name: null,
    icon: null,
    published: false,
  })
  assert.equal(await store.edition('ada', 'capitales', 'en'), null)
  assert.deepEqual(present(statements[0]).values, ['ada', 'capitales', 'fr'])
})

void test('a follow is added once and keeps its first date; removed and checked', async () => {
  const { payload, statements } = fakeDrizzle(
    [],
    [{ created_at: '2026-12-01T00:00:00.000Z' }],
    [],
    [],
    [],
    [{ '?column?': 1 }],
    [],
  )
  const store = payloadFollowsStore(payload)
  assert.deepEqual(await store.add(7, 8, AT), new Date('2026-12-01T00:00:00.000Z'))
  assert.match(present(statements[0]).text, /ON CONFLICT \(customer_id, edition_id\) DO NOTHING/)
  // No row read back: the date given.
  assert.deepEqual(await store.add(7, 8, AT), AT)
  await store.remove(7, 8)
  assert.match(present(statements[4]).text, /^DELETE FROM follows WHERE customer_id = \?/)
  assert.equal(await store.has(7, 8), true)
  assert.equal(await store.has(7, 9), false)
})

void test("a customer's follows are listed with their date, and all removed with their decks", async () => {
  const { payload, statements } = fakeDrizzle(
    [{ ...editionRow, followed_at: new Date('2026-12-02T00:00:00.000Z') }],
    [{ deck: '4' }, { deck: null }, { deck: 6 }],
  )
  const store = payloadFollowsStore(payload)
  assert.deepEqual(await store.list(7), [
    { ...edition, followedAt: new Date('2026-12-02T00:00:00.000Z') },
  ])
  assert.deepEqual(await store.removeAll(7), [4, 6])
  assert.match(present(statements[1]).text, /^WITH gone AS \(DELETE FROM follows/)
})
