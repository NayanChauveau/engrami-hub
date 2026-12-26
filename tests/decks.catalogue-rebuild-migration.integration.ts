import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import {
  commitTransaction,
  createLocalReq,
  getPayload,
  initTransaction,
  killTransaction,
} from 'payload'
import config from '../src/payload.config'
import { approveDeck, chooseHandle, createDeck } from '../src/modules/decks/server'
import { transactionDb } from '../src/modules/decks/adapters/payload/transaction-db'
import { closeAuth } from '../src/modules/accounts/server'

// Production after PR #22 (26 December 2026): published decks, an empty catalogue read model, and
// the rebuild job queued by migration 000200 never run (Payload starts its autorun crons only on a
// request to its REST API or administration, never on the public pages). The site's migration
// 20261228_000400 rebuilds the read model itself, at deploy, without the job queue.
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const payload = await getPayload({ config })
const db = payload.db.drizzle
const rows = async (query: ReturnType<typeof sql>) =>
  ((await db.execute(query)) as { rows: Record<string, unknown>[] }).rows
const u = randomUUID().slice(0, 6)
const tag = `rebuild-${u}`

async function deck(label: string, approve: boolean) {
  const owner = await payload.create({
    collection: 'customers',
    data: { authUserId: randomUUID(), email: `rebuild-${label}-${u}@example.test` },
  })
  await chooseHandle(payload, owner.id, `rebuild-${label}-${u}`)
  const { deck: created } = await createDeck(payload, owner.id, 'deck', [tag])
  const edition = await payload.create({
    collection: 'editions',
    data: { deck: created.id, code: 'fr' },
  })
  const version = await payload.create({
    collection: 'versions',
    data: {
      edition: edition.id,
      version: 'v1',
      receivedAt: new Date('2026-12-01T00:00:00Z').toISOString(),
      summary: { name: `Deck ${label}`, languages: ['fr'], notes: 2, size: 100 },
      files: { 'deck.json': { sha256: 'a'.repeat(64), size: 10 } },
      deckJsonSha256: 'a'.repeat(64),
    },
  })
  await payload.update({
    collection: 'editions',
    id: edition.id,
    data: { latestVersion: version.id },
  })
  if (approve) await approveDeck(payload, created.id)
  return created.id
}

try {
  const published = await deck('published', true)
  const pending = await deck('pending', false)
  // The production state: the read model as migration 000100 left it, nothing run since.
  await db.execute(sql`DELETE FROM catalogue_entries`)
  await db.execute(sql`DELETE FROM tag_counts`)
  await db.execute(sql`DELETE FROM catalogue_meta`)
  // and the rebuild that migration 000200 queued, still waiting.
  await db.execute(sql`DELETE FROM payload_jobs WHERE task_slug = 'decks-catalogue-rebuild'`)
  const backfill = await import('../src/migrations/20261228_000200_catalogue_backfill')
  await backfill.up({ db, payload, req: {} as never, session: undefined } as never)
  const waiting = sql`SELECT 1 FROM payload_jobs WHERE task_slug = 'decks-catalogue-rebuild'`
  assert.equal((await rows(waiting)).length, 1, 'the rebuild of 000200 waits')

  // As `payload migrate` runs a migration (@payloadcms/drizzle migrate.js): its own request, in a
  // transaction, `db` being that transaction.
  const { up } = await import('../src/migrations/20261228_000400_catalogue_rebuild')
  const req = await createLocalReq({}, payload)
  await initTransaction(req)
  try {
    await up({ db: await transactionDb(payload, req), payload, req })
    await commitTransaction(req)
  } catch (error) {
    await killTransaction(req)
    throw error
  }

  const decks = (await rows(sql`SELECT deck FROM catalogue_entries`)).map((row) =>
    Number(row['deck']),
  )
  assert.ok(decks.includes(published), 'the published deck is in the catalogue')
  assert.ok(!decks.includes(pending), 'a deck not approved stays out')
  assert.equal(
    Number((await rows(sql`SELECT decks FROM tag_counts WHERE tag = ${tag}`))[0]?.['decks']),
    1,
    'the tag suggestions count the published deck',
  )
  assert.equal(
    (await rows(sql`SELECT 1 FROM catalogue_meta WHERE key = 'repaired_since'`)).length,
    1,
    'the hourly refresh has its starting point',
  )
  assert.equal((await rows(waiting)).length, 0, 'the waiting rebuild was run, not left behind')
  console.log('  ✔ the migration fills the empty catalogue read model, without the job queue')
} finally {
  await closeAuth()
  await payload.destroy()
}
