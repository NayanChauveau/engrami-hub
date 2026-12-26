import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { catalogueMaintenance } from '../src/modules/decks/composition'
import { approveDeck, chooseHandle, createDeck } from '../src/modules/decks/server'
import { closeAuth } from '../src/modules/accounts/server'

// The hourly refresh repairs the catalogue's drift on the real database: a write path whose
// catalogue write failed (simulated by changing the collections without it) is healed by the next
// run — a hidden deck leaves the catalogue, an approved or republished one appears or changes, a
// row whose tags drifted is rewritten, and a row left behind by a race is removed even when its
// deck changed before the last run.
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const payload = await getPayload({ config })
const db = payload.db.drizzle
const rows = async (query: ReturnType<typeof sql>) =>
  ((await db.execute(query)) as { rows: Record<string, unknown>[] }).rows
const u = randomUUID().slice(0, 6)
const refresh = () => catalogueMaintenance(payload).refreshCounters()
const failures: string[] = []

async function check(name: string, work: () => Promise<void>) {
  try {
    await work()
    console.log(`  ✔ ${name}`)
  } catch (error) {
    failures.push(name)
    // One line per failure (the runner shows only the end of a failed script's output).
    const message = error instanceof Error ? error.message.split('\n').slice(0, 8).join(' ') : ''
    const line =
      error instanceof Error
        ? error.stack?.split('\n').find((l) => l.includes('catalogue-repair.integration'))
        : ''
    console.log(`  ✖ ${name}: ${message || String(error)} ${line?.trim() ?? ''}`)
  }
}

const entry = async (deck: number) =>
  (await rows(sql`SELECT name, tags FROM catalogue_entries WHERE deck = ${deck}`))[0] ?? null

const version = (edition: number, name: string, label: string) =>
  payload.create({
    collection: 'versions',
    data: {
      edition,
      version: label,
      receivedAt: new Date('2026-12-01T00:00:00Z').toISOString(),
      summary: { name, languages: ['fr'], notes: 2, size: 100 },
      files: { 'deck.json': { sha256: 'a'.repeat(64), size: 10 } },
      deckJsonSha256: 'a'.repeat(64),
    },
  })

/** A deck of its own author with one published edition; approved unless said otherwise. */
async function deck(label: string, options: { approve?: boolean; tags?: string[] } = {}) {
  const owner = await payload.create({
    collection: 'customers',
    data: { authUserId: randomUUID(), email: `repair-${label}-${u}@example.test` },
  })
  await chooseHandle(payload, owner.id, `repair-${label}-${u}`)
  const { deck: created } = await createDeck(
    payload,
    owner.id,
    'deck',
    options.tags ?? [`repair-${u}`],
  )
  const edition = await payload.create({
    collection: 'editions',
    data: { deck: created.id, code: 'fr' },
  })
  const first = await version(edition.id, `Ancien ${label}`, 'v1')
  await payload.update({
    collection: 'editions',
    id: edition.id,
    data: { latestVersion: first.id },
  })
  if (options.approve !== false) await approveDeck(payload, created.id)
  return { id: created.id, edition: edition.id }
}

try {
  // A first run: the watermark is set, later runs only look at what changed since.
  await refresh()
  await check('the refresh stores its watermark', async () => {
    assert.equal(
      (await rows(sql`SELECT 1 FROM catalogue_meta WHERE key = 'repaired_since'`)).length,
      1,
    )
  })

  await check('a hide whose catalogue write failed: the next refresh removes the row', async () => {
    const hidden = await deck('hide')
    assert.ok(await entry(hidden.id))
    // The hide commits, its catalogue write is lost (no row update).
    await db.execute(
      sql`UPDATE decks SET status = 'hidden', updated_at = now() WHERE id = ${hidden.id}`,
    )
    assert.ok(await entry(hidden.id), 'still listed before the repair')
    await refresh()
    assert.equal(await entry(hidden.id), null)
  })

  await check(
    'an approval whose catalogue write failed: the next refresh adds the row',
    async () => {
      const pending = await deck('approve', { approve: false })
      assert.equal(await entry(pending.id), null)
      await db.execute(
        sql`UPDATE decks SET status = 'approved', approved_at = now(), updated_at = now() WHERE id = ${pending.id}`,
      )
      await refresh()
      assert.equal((await entry(pending.id))?.['name'], 'Ancien approve')
    },
  )

  await check(
    'a publish whose catalogue write failed: the next refresh shows the new version',
    async () => {
      const published = await deck('publish')
      assert.equal((await entry(published.id))?.['name'], 'Ancien publish')
      const next = await version(published.edition, 'Nouveau publish', 'v2')
      await db.execute(
        sql`UPDATE editions SET latest_version_id = ${next.id}, updated_at = now() WHERE id = ${published.edition}`,
      )
      await refresh()
      assert.equal((await entry(published.id))?.['name'], 'Nouveau publish')
    },
  )

  await check('a tag removal whose catalogue write failed: the row’s tags follow', async () => {
    const tagged = await deck('tags', { tags: [`keep-${u}`, `drop-${u}`] })
    assert.deepEqual(((await entry(tagged.id))?.['tags'] as string[]).sort(), [
      `drop-${u}`,
      `keep-${u}`,
    ])
    await db.execute(
      sql`DELETE FROM deck_tags WHERE deck_id = ${tagged.id} AND tag_id = (SELECT id FROM tags WHERE slug = ${`drop-${u}`})`,
    )
    await refresh()
    assert.deepEqual((await entry(tagged.id))?.['tags'], [`keep-${u}`])
  })

  await check('a row left for a deck hidden before the last run is removed too', async () => {
    const stale = await deck('stale')
    // Hidden long ago (before the watermark), its row written back by a racing rebuild.
    await db.execute(
      sql`UPDATE decks SET status = 'hidden', updated_at = '2000-01-01T00:00:00Z' WHERE id = ${stale.id}`,
    )
    assert.ok(await entry(stale.id))
    await refresh()
    assert.equal(await entry(stale.id), null)
  })

  await check('a run with nothing changed changes nothing', async () => {
    const steady = await deck('steady')
    await refresh()
    const before = await entry(steady.id)
    await refresh()
    assert.deepEqual(await entry(steady.id), before)
  })

  if (failures.length > 0)
    throw new Error(
      `Réparation du catalogue : ${failures.length} échec(s) : ${failures.join(' | ')}`,
    )
  console.log('Catalogue repair: hide, approve, publish, tag drift and stale rows healed.')
} finally {
  await closeAuth()
  await payload.destroy()
}
