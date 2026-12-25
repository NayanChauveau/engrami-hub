import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { follows } from '../src/modules/decks/composition'
import { approveDeck, chooseHandle, createDeck, hideDeck } from '../src/modules/decks/server'
import { closeAuth } from '../src/modules/accounts/server'
import { TEST_TAGS } from './support/in-memory-tags'

// Follows on the real store: one follow per (customer, edition) under concurrency, a hidden deck
// listed withdrawn, the account deletion, and no access through Payload's API.
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const payload = await getPayload({ config })
const customer = (email: string) =>
  payload.create({ collection: 'customers', data: { authUserId: randomUUID(), email } })
try {
  const author = await customer('follow-author@example.test')
  const handle = `suivi-${randomUUID().slice(0, 8)}`
  await chooseHandle(payload, author.id, handle)
  const { deck } = await createDeck(payload, author.id, 'verbes', TEST_TAGS)
  for (const code of ['fr', 'fr-x']) {
    const edition = await payload.create({
      collection: 'editions',
      data: { deck: deck.id, code },
    })
    const version = await payload.create({
      collection: 'versions',
      data: {
        edition: edition.id,
        version: 'v1',
        receivedAt: new Date().toISOString(),
        summary: { name: `Verbes ${code}`, icon: '📚', notes: 1 },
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
  const api = follows(payload)
  const origin = payload.config.serverURL.replace(/\/+$/, '')
  const fr = `${origin}/d/${handle}/verbes/fr/`
  const frX = `${origin}/d/${handle}/verbes/fr-x/`
  const learner = await customer('follow-learner@example.test')

  // Pending: its author only.
  assert.equal(await api.follow(learner.id, fr), 'not_found')
  const own = await api.follow(author.id, fr)
  assert.ok(own !== 'not_found')
  assert.equal(own.state, 'available')
  assert.equal(own.name, 'Verbes fr')
  await approveDeck(payload, deck.id)

  // Concurrent follows of the same edition: one row, the same date for all.
  const results = await Promise.all(Array.from({ length: 6 }, () => api.follow(learner.id, fr)))
  const views = results.filter((r) => typeof r !== 'string')
  assert.equal(views.length, 6)
  assert.equal(new Set(views.map((r) => r.followedAt.getTime())).size, 1)
  const counted = await payload.count({
    collection: 'follows',
    where: { customer: { equals: learner.id } },
    overrideAccess: true,
  })
  assert.equal(counted.totalDocs, 1)
  assert.notEqual(await api.follow(learner.id, frX), 'not_found')
  const listed = await api.list(learner.id)
  assert.deepEqual(
    listed.follows.map((f) => [f.address, f.state, f.icon]),
    [
      // Sorted by address code point: `-` comes before `/`.
      [frX, 'available', '📚'],
      [fr, 'available', '📚'],
    ],
  )
  assert.equal(await api.isFollowing(learner.id, frX), true)

  // The database itself refuses a duplicate.
  await assert.rejects(
    payload.db.drizzle.execute(
      sql`INSERT INTO follows (customer_id, edition_id) SELECT customer_id, edition_id FROM follows WHERE customer_id = ${learner.id} LIMIT 1`,
    ),
  )

  // Hidden: still listed, withdrawn; the revision moved.
  await hideDeck(payload, deck.id, 'test')
  const hidden = await api.list(learner.id)
  assert.deepEqual(
    hidden.follows.map((f) => f.state),
    ['withdrawn', 'withdrawn'],
  )
  assert.notEqual(hidden.revision, listed.revision)
  await api.unfollow(learner.id, frX)
  await api.unfollow(learner.id, frX)
  assert.equal((await api.list(learner.id)).follows.length, 1)

  // Nobody reads or writes follows through Payload's API but administrators reading.
  await assert.rejects(payload.find({ collection: 'follows', overrideAccess: false }), {
    status: 403,
  })
  await assert.rejects(
    payload.create({
      collection: 'follows',
      data: { customer: learner.id, edition: 1 },
      overrideAccess: false,
      user: { ...learner, collection: 'customers' },
    }),
  )

  // Deleting the account deletes its follows (in the deletion's transaction), not the others'.
  await payload.delete({ collection: 'customers', id: learner.id })
  assert.deepEqual((await api.list(learner.id)).follows, [])
  assert.equal(
    (await payload.count({ collection: 'follows', overrideAccess: true })).totalDocs,
    1,
    "the author's own follow stays",
  )
  console.log('Follows: concurrency, uniqueness, withdrawn, deletion and permissions passed.')
} finally {
  await closeAuth()
  await payload.destroy()
}
