import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { deckReports } from '../src/modules/decks/composition'
import { approveDeck, chooseHandle, createDeck, reportDeck } from '../src/modules/decks/server'
import { closeAuth } from '../src/modules/accounts/server'

// « Signaler ce deck » on the real database: a report stored without account or address, refused
// on a deck not published, the editor's queue with the deck's path, « Masquer le deck » (the deck
// hidden with its reason, every open report settled and its contact erased) and « Ignorer », the
// purge by age, the reports deleted with their deck, and read by administrators only.
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const payload = await getPayload({ config })
const db = payload.db.drizzle
const rows = async (query: ReturnType<typeof sql>) =>
  ((await db.execute(query)) as { rows: Record<string, unknown>[] }).rows
const u = randomUUID().slice(0, 6)
const failures: string[] = []
let keys = 0
/** A fresh visitor address for each report: the per-address limit is not what is tested here. */
const key = () => `198.51.100.${String(++keys)}-${u}`

/** Runs one case; a failure is reported and the next case still runs (all listed at the end). */
async function check(name: string, work: () => Promise<void>) {
  try {
    await work()
    console.log(`  ✔ ${name}`)
  } catch (error) {
    failures.push(name)
    const message = error instanceof Error ? error.message.split('\n').slice(0, 8).join(' ') : ''
    console.log(`  ✖ ${name}: ${message || String(error)}`)
  }
}

const customer = (label: string) =>
  payload.create({
    collection: 'customers',
    data: {
      authUserId: randomUUID(),
      email: `${label}-${u}-${randomUUID().slice(0, 4)}@example.test`,
    },
  })

/** A deck with one published edition, of its own author; approved unless `pending`. */
async function deck(deckId: string, { pending = false } = {}) {
  const owner = await customer(`rep-${deckId}`)
  await chooseHandle(payload, owner.id, `rep-${deckId}-${u}`)
  const { deck } = await createDeck(payload, owner.id, deckId, [`anatomie-${u}`])
  const edition = await payload.create({
    collection: 'editions',
    data: { deck: deck.id, code: 'fr' },
  })
  const version = await payload.create({
    collection: 'versions',
    data: {
      edition: edition.id,
      version: 'v1',
      receivedAt: new Date('2026-12-01T00:00:00Z').toISOString(),
      summary: { name: `Deck ${deckId}`, languages: ['fr'], notes: 2, size: 100 },
      files: { 'deck.json': { sha256: 'a'.repeat(64), size: 10 } },
      deckJsonSha256: 'a'.repeat(64),
    },
  })
  await payload.update({
    collection: 'editions',
    id: edition.id,
    data: { latestVersion: version.id },
  })
  if (!pending) await approveDeck(payload, deck.id)
  return { id: deck.id, handle: `rep-${deckId}-${u}`, deckId }
}

const copyright = {
  reason: 'copyright',
  work: 'Netter, Atlas d’anatomie humaine, 7e éd., planches 12 à 40',
  details: 'Les images des cartes 1 à 30 sont scannées du livre.',
  contact: 'droits@editeur.example',
}
const reportsOf = (deckId: number) =>
  rows(
    sql`SELECT id, reason, work, details, contact, settled_at, outcome FROM deck_reports WHERE deck_id = ${deckId} ORDER BY id`,
  )

try {
  await check('R1: anyone reports a published deck; nothing but the report is kept', async () => {
    const d = await deck('netter')
    assert.deepEqual(await reportDeck(payload, key(), d.id, copyright), { ok: true })
    const [row] = await reportsOf(d.id)
    assert.ok(row)
    assert.equal(row['reason'], 'copyright')
    assert.equal(row['work'], copyright.work)
    assert.equal(row['contact'], 'droits@editeur.example')
    assert.equal(row['settled_at'], null)
    const columns = (
      await rows(
        sql`SELECT column_name FROM information_schema.columns WHERE table_name = 'deck_reports'`,
      )
    ).map((c) => String(c['column_name']))
    // No account, no address: the limit counts the address in memory only.
    assert.ok(!columns.some((c) => /person|customer|ip|identity/.test(c)), columns.join())
  })

  await check('R2: a pending deck, a missing one and bad fields are refused', async () => {
    const d = await deck('pending', { pending: true })
    assert.deepEqual(await reportDeck(payload, key(), d.id, copyright), {
      ok: false,
      error: 'not_found',
    })
    assert.deepEqual(await reportDeck(payload, key(), 2_000_000_000, copyright), {
      ok: false,
      error: 'not_found',
    })
    const open = await deck('fields')
    assert.deepEqual(await reportDeck(payload, key(), open.id, { ...copyright, work: '' }), {
      ok: false,
      error: 'work_required',
    })
    assert.equal((await reportsOf(d.id)).length + (await reportsOf(open.id)).length, 0)
  })

  await check('R3: the queue, oldest first, with the deck’s public path', async () => {
    const d = await deck('queue')
    await reportDeck(payload, key(), d.id, copyright)
    await reportDeck(payload, key(), d.id, {
      reason: 'personal_data',
      work: 'ignored',
      details: 'Un nom de patient',
      contact: '',
    })
    const mine = (await deckReports(payload).queue()).filter((r) => r.deck === d.id)
    assert.deepEqual(
      mine.map((r) => [r.reason, r.work, r.contact, r.path]),
      [
        [
          'copyright',
          copyright.work,
          'droits@editeur.example',
          { handle: d.handle, deckId: 'queue' },
        ],
        ['personal_data', '', null, { handle: d.handle, deckId: 'queue' }],
      ],
    )
  })

  await check(
    'R4: « Masquer le deck » hides it with its reason and settles every open report, contacts erased',
    async () => {
      const d = await deck('hide')
      await reportDeck(payload, key(), d.id, copyright)
      await reportDeck(payload, key(), d.id, copyright)
      const [first] = await reportsOf(d.id)
      const reason = 'Images reprises d’un manuel protégé, sans autorisation de l’éditeur.'
      assert.deepEqual(await deckReports(payload).hide(Number(first?.['id']), reason), { ok: true })
      const [deckRow] = await rows(sql`SELECT status, hidden_reason FROM decks WHERE id = ${d.id}`)
      assert.deepEqual(deckRow, { status: 'hidden', hidden_reason: reason })
      const settled = await reportsOf(d.id)
      assert.deepEqual(
        settled.map((r) => [r['outcome'], r['contact'], r['settled_at'] !== null]),
        [
          ['hidden', null, true],
          ['hidden', null, true],
        ],
      )
      // A hidden deck can no longer be reported, and a settled report not acted on again.
      assert.deepEqual(await reportDeck(payload, key(), d.id, copyright), {
        ok: false,
        error: 'not_found',
      })
      assert.deepEqual(await deckReports(payload).dismiss(Number(first?.['id'])), {
        ok: false,
        error: 'not_found',
      })
    },
  )

  await check('R5: « Ignorer » settles that report alone; the deck stays published', async () => {
    const d = await deck('dismiss')
    await reportDeck(payload, key(), d.id, copyright)
    await reportDeck(payload, key(), d.id, copyright)
    const [first, second] = await reportsOf(d.id)
    assert.deepEqual(await deckReports(payload).dismiss(Number(first?.['id'])), { ok: true })
    const [deckRow] = await rows(sql`SELECT status FROM decks WHERE id = ${d.id}`)
    assert.equal(deckRow?.['status'], 'approved')
    const after = await reportsOf(d.id)
    assert.deepEqual(
      after.map((r) => [r['id'], r['outcome'], r['contact']]),
      [
        [first?.['id'], 'dismissed', null],
        [second?.['id'], null, 'droits@editeur.example'],
      ],
    )
  })

  await check(
    'R6: the purge erases contacts after 180 days, settled reports after a year',
    async () => {
      const d = await deck('purge')
      for (let i = 0; i < 3; i++) await reportDeck(payload, key(), d.id, copyright)
      const [old, settledLongAgo, recent] = await reportsOf(d.id)
      await db.execute(
        sql`UPDATE deck_reports SET created_at = now() - interval '200 days' WHERE id = ${old?.['id']}`,
      )
      await db.execute(
        sql`UPDATE deck_reports SET created_at = now() - interval '500 days', settled_at = now() - interval '400 days', outcome = 'dismissed', contact = NULL WHERE id = ${settledLongAgo?.['id']}`,
      )
      const counts = await deckReports(payload).purge()
      assert.ok(counts.contacts >= 1 && counts.reports >= 1, JSON.stringify(counts))
      const left = await reportsOf(d.id)
      assert.deepEqual(
        left.map((r) => [r['id'], r['contact']]),
        [
          [old?.['id'], null],
          [recent?.['id'], 'droits@editeur.example'],
        ],
      )
    },
  )

  await check('R7: a deck’s reports go with it (the foreign key cascades)', async () => {
    const [rule] = await rows(
      sql`SELECT rc.delete_rule FROM information_schema.referential_constraints rc
        JOIN information_schema.key_column_usage k ON k.constraint_name = rc.constraint_name
        WHERE k.table_name = 'deck_reports' AND k.column_name = 'deck_id'`,
    )
    assert.equal(rule?.['delete_rule'], 'CASCADE')
  })

  await check('R8: only administrators read the reports through Payload', async () => {
    const reader = await customer('rep-reader')
    const asReader = await payload
      .find({
        collection: 'deck-reports',
        user: { ...reader, collection: 'customers' as const },
        overrideAccess: false,
        limit: 1,
      })
      .then((found) => found.docs.length)
      .catch(() => 0)
    assert.equal(asReader, 0)
    const asNobody = await payload
      .find({ collection: 'deck-reports', overrideAccess: false, limit: 1 })
      .then((found) => found.docs.length)
      .catch(() => 0)
    assert.equal(asNobody, 0)
  })

  if (failures.length > 0)
    throw new Error(`Signalements de decks : ${failures.length} échec(s) : ${failures.join(' | ')}`)
  console.log(
    'Deck reports: report, refusals, queue, hide, dismiss, purge, cascade, access passed.',
  )
} finally {
  await closeAuth()
  await payload.destroy()
}
