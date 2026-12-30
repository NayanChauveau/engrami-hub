import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { payloadStatsStore } from '../src/modules/decks/adapters/payload/stats-store'
import { utcDay } from '../src/modules/decks/domain/stats'
import { chooseHandle, createDeck, hideDeck, regenerateToken } from '../src/modules/decks/server'
import { deckJson, editionArchive } from './support/deck-archive'
import { present } from './support/present'
import { TEST_TAGS } from './support/in-memory-tags'

// Counting deck.json requests on the production build (tests/run.mjs, DECK_STATS_FLUSH_MS=300):
// the add-on's requests are counted by the spec's table, nothing else is, and the counts reach
// `deck-stats` through the periodic flush.
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Une base isolée finissant par _test est requise.')
const origin = present(process.env['TEST_ORIGIN'])
const payload = await getPayload({ config })
const store = payloadStatsStore(payload)

const customer = await payload.create({
  collection: 'customers',
  data: { authUserId: randomUUID(), email: `stats-${randomBytes(3).toString('hex')}@example.test` },
  overrideAccess: true,
})
await chooseHandle(payload, customer.id, 'statsy')
const { deck } = await createDeck(payload, customer.id, 'verbs', TEST_TAGS)
const token = await regenerateToken(payload, customer.id, 'verbs')
const published = await fetch(`${origin}/api/envois/publish/fr`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/gzip', Authorization: `Bearer ${token}` },
  body: new Uint8Array(
    await editionArchive(deckJson({ edition: 'fr', version: '2026-12-24-v1' }), []),
  ),
})
assert.equal(published.status, 200, await published.text())

const base = '/d/statsy/verbs/fr'
async function get(path: string, headers: Record<string, string>, method = 'GET') {
  const response = await fetch(`${origin}${base}${path}`, { method, headers })
  await response.arrayBuffer()
  return response
}
const addon = (fetchHeader?: string, extra: Record<string, string> = {}) => ({
  'User-Agent': 'Engrami',
  ...(fetchHeader ? { 'X-Engrami-Fetch': fetchHeader } : {}),
  ...extra,
})

/** Sums over every day (a run across midnight splits the counts). */
async function totals(): Promise<Record<string, number>> {
  const sums: Record<string, number> = {}
  for (const row of await store.daily(deck.id, '2026-01-01'))
    sums[row.metric] = (sums[row.metric] ?? 0) + row.count
  return sums
}

try {
  const days = new Set([utcDay(new Date())])
  const first = await get('/deck.json', addon('install'))
  assert.equal(first.status, 200)
  const etag = present(first.headers.get('etag'))
  assert.equal((await get('/deck.json', addon('install'))).status, 200)
  assert.equal((await get('/deck.json', addon('update'))).status, 200)
  assert.equal((await get('/deck.json', addon('apply'))).status, 200) // not counted
  assert.equal((await get('/deck.json', addon('check', { 'If-None-Match': etag }))).status, 304)
  assert.equal((await get('/deck.json', addon(undefined, { 'If-None-Match': etag }))).status, 304)
  assert.equal((await get('/deck.json', addon())).status, 200) // unknown
  // An empty If-None-Match is no If-None-Match: unknown, not check.
  assert.equal((await get('/deck.json', addon(undefined, { 'If-None-Match': '' }))).status, 200)
  assert.equal(
    (await get('/deck.json', { 'User-Agent': 'Mozilla/5.0', 'X-Engrami-Fetch': 'install' })).status,
    200,
  )
  assert.equal((await get('/deck.json', addon('install'), 'HEAD')).status, 200)
  assert.equal((await get('/media/a.png', addon('install'))).status, 200)
  days.add(utcDay(new Date()))

  // A hidden deck is gone and not counted.
  await hideDeck(payload, deck.id, 'test')
  assert.equal((await get('/deck.json', addon('install'))).status, 410)

  const expected = { install: 2, update: 1, check: 2, unknown: 2 }
  const deadline = Date.now() + 5000
  let sums = await totals()
  // Sorted entries: the keys come in the order the rows are read, not the one of `expected`.
  const sorted = (counts: Record<string, number>) => JSON.stringify(Object.entries(counts).sort())
  while (sorted(sums) !== sorted(expected) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100))
    sums = await totals()
  }
  assert.deepEqual(Object.fromEntries(Object.entries(sums).sort()), {
    check: 2,
    install: 2,
    unknown: 2,
    update: 1,
  })
  // Two more flush rounds: nothing is written twice.
  await new Promise((resolve) => setTimeout(resolve, 800))
  assert.deepEqual(await totals(), sums)
  const rows = await store.daily(deck.id, '2026-01-01')
  assert.ok(
    rows.every((row) => row.edition === 'fr' && days.has(row.day)),
    JSON.stringify(rows),
  )

  console.log('Statistiques : installations, mises à jour et vérifications de deck.json comptées.')
} finally {
  await payload.destroy()
}
