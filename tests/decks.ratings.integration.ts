import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { payloadRatingsStore } from '../src/modules/decks/adapters/payload/ratings-store'
import { chooseHandle, createDeck } from '../src/modules/decks/server'
import { closeAuth } from '../src/modules/accounts/server'

// The ratings storage on the real database: one rating per (subject, person) under concurrency,
// reports removed with their rating, hide and dismiss marking reports handled, the account
// deletion in one statement, and no access through Payload's API but the administrator's.
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const payload = await getPayload({ config })
const store = payloadRatingsStore(payload)

/** Postgres's error code, on the error or on its cause (drizzle wraps the driver's error). */
const pgCode = (error: unknown): unknown => {
  const own: unknown =
    typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined
  const cause: unknown =
    typeof error === 'object' && error !== null ? Reflect.get(error, 'cause') : undefined
  return (
    own ?? (typeof cause === 'object' && cause !== null ? Reflect.get(cause, 'code') : undefined)
  )
}
const UNIQUE_VIOLATION = (error: unknown) => pgCode(error) === '23505'

/** A signed-in account with its public name (an `authors` entry). */
async function person(label: string) {
  const customer = await payload.create({
    collection: 'customers',
    data: { authUserId: randomUUID(), email: `${label}-${randomUUID().slice(0, 8)}@example.test` },
  })
  const handle = `avis-${randomUUID().slice(0, 8)}`
  await chooseHandle(payload, customer.id, handle)
  const authors = await payload.find({
    collection: 'authors',
    where: { customer: { equals: customer.id } },
    overrideAccess: true,
  })
  const author = authors.docs[0]
  assert.ok(author)
  return { id: customer.id, nameId: author.id, handle }
}
const count = async (collection: 'ratings' | 'rating-reports', field: string, value: number) =>
  (
    await payload.count({
      collection,
      where: { [field]: { equals: value } },
      overrideAccess: true,
    })
  ).totalDocs
const rate = (subject: number, who: { id: number; nameId: number }, stars: number) =>
  store.save({
    subject,
    person: who.id,
    nameId: who.nameId,
    stars,
    body: `${stars}`,
    at: new Date(),
  })
const report = (rating: number, who: { id: number }) =>
  store.report({ rating, person: who.id, reason: 'spam', note: 'n', at: new Date() })

try {
  const owner = await person('owner')
  const [a, b, c, d] = await Promise.all([person('a'), person('b'), person('c'), person('d')])
  const { deck } = await createDeck(payload, owner.id, 'avis')
  const subject = deck.id

  // Concurrent first saves: one row, stars from one of them.
  await Promise.all(
    [1, 2, 3, 4].map((stars) =>
      store.save({ subject, person: a.id, nameId: a.nameId, stars, body: '', at: new Date() }),
    ),
  )
  assert.equal(await count('ratings', 'subject', subject), 1)
  const first = await store.ofPerson(subject, a.id)
  assert.ok(first && [1, 2, 3, 4].includes(first.stars))
  assert.equal(first.handle, a.handle)
  assert.equal(first.nameId, a.nameId)

  // The database refuses a duplicate (subject, person), and a duplicate (rating, person) report.
  await assert.rejects(
    payload.db.drizzle.execute(
      sql`INSERT INTO ratings (subject_id, person_id, name_id, stars) SELECT subject_id, person_id, name_id, stars FROM ratings WHERE subject_id = ${subject} LIMIT 1`,
    ),
    UNIQUE_VIOLATION,
  )

  // Summary over visible ratings only: 4 and 2 → 3; hiding the 2 → 4, count 1.
  await rate(subject, a, 4)
  await rate(subject, b, 2)
  assert.deepEqual(await store.summary(subject), { average: 3, count: 2 })
  const rb = await store.ofPerson(subject, b.id)
  assert.ok(rb)
  assert.equal(await store.hide(rb.id, 'insultes', new Date()), true)
  assert.deepEqual(await store.summary(subject), { average: 4, count: 1 })
  assert.deepEqual(
    (await store.list(subject, { offset: 0, limit: 20, exceptPerson: null })).map((r) => r.id),
    [(await store.ofPerson(subject, a.id))?.id],
  )

  // A second save keeps the answer and the hidden state, and replaces stars and body.
  await store.setAnswer(rb.id, 'merci', new Date())
  await store.save({
    subject,
    person: b.id,
    nameId: b.nameId,
    stars: 5,
    body: 'mieux',
    at: new Date(),
  })
  const again = await store.byId(rb.id)
  assert.ok(again)
  assert.equal(again.answer, 'merci')
  assert.equal(again.hidden, true)
  assert.equal(again.stars, 5)
  assert.equal(again.body, 'mieux')
  assert.deepEqual(await store.summary(subject), { average: 4, count: 1 })
  // The administrator shows it again (the reason is only required while hidden).
  await payload.update({
    collection: 'ratings',
    id: rb.id,
    data: { hidden: false },
    overrideAccess: true,
  })
  assert.deepEqual(await store.summary(subject), { average: 4.5, count: 2 })
  // Hiding without a reason is refused by the collection (a rating never hidden has none).
  const never = await store.ofPerson(subject, a.id)
  assert.ok(never)
  await assert.rejects(
    payload.update({
      collection: 'ratings',
      id: never.id,
      data: { hidden: true },
      overrideAccess: true,
    }),
  )

  // remove() of a rating with two reports: both reports and the rating gone.
  const rc = await (async () => {
    await rate(subject, c, 3)
    return store.ofPerson(subject, c.id)
  })()
  assert.ok(rc)
  await report(rc.id, a)
  await report(rc.id, b)
  await report(rc.id, b) // a second report changes nothing
  assert.equal(await count('rating-reports', 'rating', rc.id), 2)
  await assert.rejects(
    payload.db.drizzle.execute(
      sql`INSERT INTO rating_reports (rating_id, person_id, reason) VALUES (${rc.id}, ${b.id}, 'spam')`,
    ),
    UNIQUE_VIOLATION,
  )
  assert.deepEqual([...(await store.reportedBy(b.id, [rc.id, rb.id]))], [rc.id])
  await store.remove(rc.id)
  assert.equal(await count('rating-reports', 'rating', rc.id), 0)
  assert.equal(await store.byId(rc.id), null)

  // payload.delete by the administrator's path: the reports go too (beforeDelete).
  await rate(subject, d, 1)
  const rd = await store.ofPerson(subject, d.id)
  assert.ok(rd)
  await report(rd.id, a)
  await payload.delete({ collection: 'ratings', id: rd.id, overrideAccess: true })
  assert.equal(await count('rating-reports', 'rating', rd.id), 0)

  // reported(): only ratings with unhandled reports; dismiss() empties it for that rating; hide()
  // marks its reports handled too.
  const ra = await store.ofPerson(subject, a.id)
  assert.ok(ra)
  await rate(subject, c, 3)
  const rc2 = await store.ofPerson(subject, c.id)
  assert.ok(rc2)
  await report(ra.id, b)
  await report(rc2.id, a)
  await report(rc2.id, b)
  const queue = await store.reported()
  const mine = queue.filter((entry) => entry.rating.subject === subject)
  assert.deepEqual(mine.map((entry) => entry.rating.id).sort(), [ra.id, rc2.id].sort())
  assert.equal(mine.find((entry) => entry.rating.id === rc2.id)?.reports.length, 2)
  assert.equal(await store.dismiss(ra.id, new Date()), true)
  assert.deepEqual(
    (await store.reported()).filter((e) => e.rating.subject === subject).map((e) => e.rating.id),
    [rc2.id],
  )
  assert.equal(await store.dismiss(0, new Date()), false)
  assert.equal(await store.hide(0, 'x', new Date()), false)
  assert.equal(await store.hide(rc2.id, 'spam', new Date()), true)
  assert.deepEqual(
    (await store.reported()).filter((e) => e.rating.subject === subject),
    [],
  )
  const handled = await payload.find({
    collection: 'rating-reports',
    where: { rating: { equals: rc2.id } },
    overrideAccess: true,
  })
  assert.equal(handled.docs.length, 2)
  assert.ok(handled.docs.every((doc) => doc.handledAt))
  const hidden = await payload.findByID({ collection: 'ratings', id: rc2.id, overrideAccess: true })
  assert.equal(hidden.hidden, true)
  assert.equal(hidden.hiddenReason, 'spam')

  // forgetPerson: their reports gone, their rating kept with person null and name kept; again, no change.
  await report(rb.id, a)
  await report(ra.id, c)
  assert.equal(await count('rating-reports', 'person', a.id), 2)
  await store.forgetPerson(a.id)
  assert.equal(await count('rating-reports', 'person', a.id), 0)
  const kept = await store.byId(ra.id)
  assert.ok(kept)
  assert.equal(kept.person, null)
  assert.equal(kept.nameId, a.nameId)
  assert.equal(kept.handle, a.handle)
  const before = JSON.stringify(await store.byId(ra.id))
  await store.forgetPerson(a.id)
  assert.equal(JSON.stringify(await store.byId(ra.id)), before)
  // Two ratings with person null on the same subject are allowed (NULLs are distinct).
  await store.forgetPerson(b.id)
  assert.equal((await store.byId(rb.id))?.person, null)
  assert.equal((await store.byId(ra.id))?.person, null)

  // Nobody reads or writes through Payload's API but administrators.
  await assert.rejects(payload.find({ collection: 'ratings', overrideAccess: false }), {
    status: 403,
  })
  await assert.rejects(payload.find({ collection: 'rating-reports', overrideAccess: false }), {
    status: 403,
  })
  console.log('ratings storage ok')
} finally {
  await closeAuth()
}
