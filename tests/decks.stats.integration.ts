import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { payloadStatsStore } from '../src/modules/decks/adapters/payload/stats-store'
import {
  approveDeck,
  catalogue,
  chooseHandle,
  createDeck,
  deckPage,
  recentDecks,
} from '../src/modules/decks/server'
import { catalogueMaintenance } from '../src/modules/decks/composition'
import { closeAuth } from '../src/modules/accounts/server'
import * as statsMigration from '../src/migrations/20261227_000000_deck_stats'
import * as locksMigration from '../src/migrations/20261228_000600_verrous_inutiles'
import { present } from './support/present'
import { TEST_TAGS } from './support/in-memory-tags'

// The stats store on the real database: the flush upsert adds up under concurrency and drops what
// matches no edition, the follows snapshot replaces, the follower counts are live, and the table
// holds nothing but ids, day, metric and count.
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const payload = await getPayload({ config })
const customer = (email: string) =>
  payload.create({ collection: 'customers', data: { authUserId: randomUUID(), email } })
try {
  const author = await customer('stats-author@example.test')
  const handle = `stats-${randomUUID().slice(0, 8)}`
  await chooseHandle(payload, author.id, handle)
  const { deck } = await createDeck(payload, author.id, 'verbes', TEST_TAGS)
  await approveDeck(payload, deck.id)
  const editions: Record<string, number> = {}
  // `en` has no version yet: it is not shown, but it is still snapshotted.
  for (const code of ['fr', 'fr-x', 'en']) {
    const edition = await payload.create({ collection: 'editions', data: { deck: deck.id, code } })
    editions[code] = edition.id
    if (code === 'en') continue
    const version = await payload.create({
      collection: 'versions',
      data: {
        edition: edition.id,
        version: 'v1',
        receivedAt: new Date().toISOString(),
        summary: { name: `Verbes ${code} ${handle}`, icon: '📚', notes: 1 },
        files: { 'deck.json': { sha256: 'a'.repeat(64), size: 10 } },
        deckJsonSha256: 'a'.repeat(64),
      },
    })
    await payload.update({
      collection: 'editions',
      id: edition.id,
      data: { latestVersion: version.id },
    })
  }
  const learnerA = await customer('stats-a@example.test')
  const learnerB = await customer('stats-b@example.test')
  const store = payloadStatsStore(payload)
  const day = '2026-12-24'

  // The flush adds up, under concurrency too.
  await store.add([{ deck: deck.id, edition: 'fr', day, metric: 'check', count: 2 }])
  await Promise.all([
    store.add([{ deck: deck.id, edition: 'fr', day, metric: 'check', count: 3 }]),
    store.add([{ deck: deck.id, edition: 'fr', day, metric: 'check', count: 4 }]),
  ])
  assert.deepEqual(await store.daily(deck.id, '2026-12-01'), [
    { edition: 'fr', day, metric: 'check', count: 9 },
  ])

  // Two overlapping flushes of the same keys, in opposite orders, never deadlock.
  const keys = (codes: string[]) =>
    codes.map((edition) => ({ deck: deck.id, edition, day, metric: 'update' as const, count: 1 }))
  await Promise.all(
    Array.from({ length: 6 }, (_, i) => store.add(keys(i % 2 ? ['fr', 'fr-x'] : ['fr-x', 'fr']))),
  )
  const updates = (await store.daily(deck.id, day)).filter((r) => r.metric === 'update')
  assert.deepEqual(
    updates.map((r) => [r.edition, r.count]),
    [
      ['fr', 6],
      ['fr-x', 6],
    ],
  )

  // The same key twice in one flush is added, not refused.
  await store.add([
    { deck: deck.id, edition: 'fr', day, metric: 'unknown', count: 1 },
    { deck: deck.id, edition: 'fr', day, metric: 'unknown', count: 2 },
  ])
  assert.equal((await store.daily(deck.id, day)).find((r) => r.metric === 'unknown')?.count, 3)

  // An unknown edition code is dropped, the rest is written.
  await store.add([
    { deck: deck.id, edition: 'nope', day, metric: 'install', count: 1 },
    { deck: deck.id, edition: 'fr-x', day, metric: 'install', count: 1 },
  ])
  const totals = await store.totals(deck.id)
  assert.equal(
    totals.find((t) => t.edition === 'nope'),
    undefined,
  )
  assert.deepEqual(
    totals.find((t) => t.edition === 'fr-x' && t.metric === 'install'),
    { edition: 'fr-x', metric: 'install', count: 1, first: day },
  )
  // Nothing at all to write is not an error.
  await store.add([])

  // All-time sums, with the first day counted; the follows metric is not among them.
  await store.add([{ deck: deck.id, edition: 'fr', day: '2026-12-20', metric: 'check', count: 5 }])
  assert.deepEqual(
    (await store.totals(deck.id)).find((t) => t.edition === 'fr' && t.metric === 'check'),
    { edition: 'fr', metric: 'check', count: 14, first: '2026-12-20' },
  )
  assert.deepEqual(
    (await store.daily(deck.id, day)).filter((r) => r.metric === 'check'),
    [{ edition: 'fr', day, metric: 'check', count: 9 }],
  )

  // Distinct followers: A follows both editions, B one.
  const follow = (who: number, edition: string) =>
    payload.create({
      collection: 'follows',
      data: { customer: who, edition: editions[edition] ?? 0 },
    })
  await follow(learnerA.id, 'fr')
  await follow(learnerA.id, 'fr-x')
  const followB = await follow(learnerB.id, 'fr')
  assert.equal(await store.followers(deck.id), 2)
  // The public pages show the same number: the catalogue, the homepage's recent decks, the deck page.
  const mine = (cards: { handle: string; deckId: string; followers: number }[]) =>
    cards.find((card) => card.handle === handle && card.deckId === 'verbes')
  // The versions and follows above were written straight to the collections: the deck's catalogue
  // row is rewritten as the write paths do. The newest first, our deck is on the first page.
  await catalogueMaintenance(payload).upsertDeck(deck.id)
  const listed = await catalogue(payload, { q: undefined, sort: 'updated', locale: 'fr' })
  assert.equal(mine(listed.decks)?.followers, 2)
  assert.equal(mine(await recentDecks(payload, { locale: 'fr', limit: 50 }))?.followers, 2)
  const opened = await deckPage(payload, {
    handle,
    deckId: 'verbes',
    edition: undefined,
    locale: 'fr',
    viewer: async () => null,
  })
  assert.equal(opened.kind === 'found' ? opened.followers : -1, 2)
  assert.deepEqual(await store.editionFollows(deck.id), [
    { edition: 'fr', count: 2 },
    { edition: 'fr-x', count: 1 },
  ])

  // The snapshot replaces: run twice the same day, after B unfollows in between.
  const follows = async () =>
    (await store.daily(deck.id, day))
      .filter((r) => r.metric === 'follows')
      .map((r) => [r.edition, r.count])
  await store.snapshotFollows(day)
  assert.deepEqual(await follows(), [
    ['en', 0],
    ['fr', 2],
    ['fr-x', 1],
  ])
  await payload.delete({ collection: 'follows', id: followB.id })
  await store.snapshotFollows(day)
  // Replaced, not added: fr is 1, not 3; `en`, followed by nobody, holds a zero.
  assert.deepEqual(await follows(), [
    ['en', 0],
    ['fr', 1],
    ['fr-x', 1],
  ])
  // The snapshot leaves the other metrics of the day alone.
  assert.equal((await store.daily(deck.id, day)).find((r) => r.metric === 'check')?.count, 9)

  // Deleting an account deletes its follows: the count is live.
  await follow(learnerB.id, 'fr')
  assert.equal(await store.followers(deck.id), 2)
  await payload.delete({ collection: 'customers', id: learnerA.id })
  assert.equal(await store.followers(deck.id), 1)
  assert.deepEqual(await store.editionFollows(deck.id), [
    { edition: 'fr', count: 1 },
    { edition: 'fr-x', count: 0 },
  ])

  // No row holds anything but ids, day, metric and count.
  const columns = await payload.db.drizzle.execute(
    sql`SELECT column_name FROM information_schema.columns WHERE table_name = 'deck_stats' ORDER BY ordinal_position`,
  )
  assert.deepEqual(
    columns.rows.map((row) => row['column_name']),
    ['id', 'deck_id', 'edition_id', 'day', 'metric', 'count', 'updated_at', 'created_at'],
  )

  // The migration's down() runs to the end (the table's drop already removes the foreign key of
  // the locked documents), keeps the other task slugs and drops its own. Rolled back. The later
  // migration that dropped deck_stats' lock column goes back first, as a real rollback would.
  {
    const slugs = async (db: typeof payload.db.drizzle, type: string) =>
      (
        await db.execute<{ label: string }>(
          sql.raw(
            `SELECT enumlabel AS label FROM pg_enum WHERE enumtypid = '"public"."${type}"'::regtype ORDER BY enumsortorder`,
          ),
        )
      ).rows.map((row) => row.label)
    const before = await slugs(payload.db.drizzle, 'enum_payload_jobs_task_slug')
    assert.ok(before.includes('decks-follows-snapshot'))
    const transaction = present(await payload.db.beginTransaction())
    const session: unknown = Reflect.get(Object(payload.db.sessions), transaction)
    try {
      const db = Reflect.get(Object(present(session)), 'db') as typeof payload.db.drizzle
      await locksMigration.down({ db, payload, req: {} as never })
      await statsMigration.down({ db, payload, req: {} as never })
      const tables = await db.execute(sql`SELECT to_regclass('public.deck_stats') AS name`)
      assert.equal(tables.rows[0]?.['name'], null)
      assert.deepEqual(
        await slugs(db, 'enum_payload_jobs_task_slug'),
        before.filter((label) => label !== 'decks-follows-snapshot'),
      )
    } finally {
      await payload.db.rollbackTransaction(transaction)
    }
    assert.deepEqual(await slugs(payload.db.drizzle, 'enum_payload_jobs_task_slug'), before)
  }

  console.log('decks.stats.integration: OK')
} finally {
  await closeAuth()
  await payload.destroy()
}
