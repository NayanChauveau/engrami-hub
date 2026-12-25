import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { makeSignature } from 'better-auth/crypto'
import { createLocalReq, getPayload, initTransaction, killTransaction } from 'payload'
import config from '../src/payload.config'
import { payloadRatingsStore } from '../src/modules/decks/adapters/payload/ratings-store'
import {
  answerRating,
  approveDeck,
  catalogue,
  chooseHandle,
  createDeck,
  followEdition,
  ratingsPage,
  removeRating,
  removeRatingAnswer,
  reportRating,
  reportedRatings,
  saveRating,
} from '../src/modules/decks/server'
import { closeAuth, getAuth } from '../src/modules/accounts/server'
import { payloadApi } from './support/payload-api'
import { present } from './support/present'
import { TEST_TAGS } from './support/in-memory-tags'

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
/** The reports of a rating with their handling date, by id. */
const handledAts = async (rating: number) =>
  (
    await payload.find({
      collection: 'rating-reports',
      where: { rating: { equals: rating } },
      sort: 'id',
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })
  ).docs.map((doc) => ({ id: doc.id, handledAt: doc.handledAt }))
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
  const { deck } = await createDeck(payload, owner.id, 'avis', TEST_TAGS)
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
  // Hiding a rating already hidden: still hidden, the reason is replaced, the reports stay as handled.
  const handledAfterHide = await handledAts(rc2.id)
  assert.equal(await store.hide(rc2.id, 'raison corrigée', new Date()), true)
  assert.equal((await store.byId(rc2.id))?.hidden, true)
  assert.equal(
    (await payload.findByID({ collection: 'ratings', id: rc2.id, overrideAccess: true }))
      .hiddenReason,
    'raison corrigée',
  )
  assert.deepEqual(await handledAts(rc2.id), handledAfterHide)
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
  assert.equal(hidden.hiddenReason, 'raison corrigée')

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
  // Through server.ts: permissions, the page, the rate limit, the account deletion.
  const wiredAuthor = await person('wired-author')
  const wired = await createDeck(payload, wiredAuthor.id, 'cartes', TEST_TAGS)
  const edition = await payload.create({
    collection: 'editions',
    data: { deck: wired.deck.id, code: 'fr' },
  })
  const wiredVersion = await payload.create({
    collection: 'versions',
    data: {
      edition: edition.id,
      version: 'v1',
      receivedAt: new Date().toISOString(),
      summary: { name: 'Cartes', icon: '📚', notes: 1 },
      files: { 'deck.json': { sha256: 'a'.repeat(64), size: 10 } },
      deckJsonSha256: 'a'.repeat(64),
    },
  })
  await payload.update({
    collection: 'editions',
    id: edition.id,
    data: { latestVersion: wiredVersion.id },
  })
  const frAddress = `${payload.config.serverURL.replace(/\/+$/, '')}/d/${wiredAuthor.handle}/cartes/fr/`
  const deckNumber = wired.deck.id
  // Pending: nothing shown, nothing accepted.
  assert.equal(await ratingsPage(payload, deckNumber, null, undefined), null)
  assert.deepEqual(await saveRating(payload, a.id, deckNumber, 4, ''), {
    ok: false,
    error: 'no_subject',
  })
  await approveDeck(payload, deckNumber)

  const learner = await payload.create({
    collection: 'customers',
    data: { authUserId: randomUUID(), email: `learner-${randomUUID().slice(0, 8)}@example.test` },
  })
  const third = await person('third')
  assert.deepEqual(await saveRating(payload, learner.id, deckNumber, 4, 'Bien'), {
    ok: false,
    error: 'not_following',
  })
  assert.notEqual(await followEdition(payload, learner.id, frAddress), 'not_found')
  assert.deepEqual(await saveRating(payload, learner.id, deckNumber, 4, 'Bien'), {
    ok: false,
    error: 'no_identity',
  })
  const learnerHandle = `eleve-${randomUUID().slice(0, 8)}`
  await chooseHandle(payload, learner.id, learnerHandle)
  assert.deepEqual(await saveRating(payload, learner.id, deckNumber, 4, 'Bien'), { ok: true })
  assert.deepEqual(await saveRating(payload, wiredAuthor.id, deckNumber, 5, ''), {
    ok: false,
    error: 'own_subject',
  })

  // The catalogue shows the average of the visible ratings; a deck without any shows none.
  const listed = async () =>
    (await catalogue(payload, { q: '', lang: '', page: undefined, sort: undefined, locale: 'fr' }))
      .decks
  assert.deepEqual((await listed()).find((d) => d.deckId === 'cartes')?.rating, {
    average: 4,
    count: 1,
  })
  const bare = await createDeck(payload, wiredAuthor.id, 'sans-avis', TEST_TAGS)
  const bareEdition = await payload.create({
    collection: 'editions',
    data: { deck: bare.deck.id, code: 'fr' },
  })
  const bareVersion = await payload.create({
    collection: 'versions',
    data: {
      edition: bareEdition.id,
      version: 'v1',
      receivedAt: new Date().toISOString(),
      summary: { name: 'Sans avis', notes: 1 },
      files: { 'deck.json': { sha256: 'b'.repeat(64), size: 10 } },
      deckJsonSha256: 'b'.repeat(64),
    },
  })
  await payload.update({
    collection: 'editions',
    id: bareEdition.id,
    data: { latestVersion: bareVersion.id },
  })
  await approveDeck(payload, bare.deck.id)
  const unrated = (await listed()).find((d) => d.deckId === 'sans-avis')
  assert.ok(unrated)
  assert.equal(unrated.rating, null)

  const learnerView = await ratingsPage(payload, deckNumber, learner.id, undefined)
  assert.ok(learnerView)
  assert.deepEqual(learnerView.summary, { average: 4, count: 1 })
  assert.equal(learnerView.own?.body, 'Bien')
  assert.deepEqual(learnerView.items, [])
  const authorView = await ratingsPage(payload, deckNumber, wiredAuthor.id, undefined)
  assert.equal(authorView?.items.length, 1)
  assert.ok(authorView)
  const shown = authorView.items[0]
  assert.ok(shown)
  assert.equal(shown.canAnswer, true)
  assert.equal(shown.handle, learnerHandle)

  assert.deepEqual(await answerRating(payload, wiredAuthor.id, shown.id, 'Merci'), { ok: true })
  assert.deepEqual(await reportRating(payload, third.id, shown.id, 'spam', ''), { ok: true })
  const queued = (await reportedRatings(payload)).find((entry) => entry.rating.id === shown.id)
  assert.deepEqual(queued?.path, { handle: wiredAuthor.handle, deckId: 'cartes' })
  // The learner reports someone else's rating too: gone with their account.
  const thirdOwn = await saveRating(payload, third.id, deckNumber, 2, '')
  assert.equal(thirdOwn.ok, false) // third does not follow the deck
  await followEdition(payload, third.id, frAddress)
  assert.deepEqual(await saveRating(payload, third.id, deckNumber, 2, ''), { ok: true })
  const thirdRating = (
    await ratingsPage(payload, deckNumber, wiredAuthor.id, undefined)
  )?.items.find((item) => item.handle === third.handle)
  assert.ok(thirdRating)
  assert.deepEqual(await reportRating(payload, learner.id, thirdRating.id, 'spam', ''), {
    ok: true,
  })

  // Account deletion: the rating and its answer stay, the learner's reports go, the third's stay.
  await payload.delete({ collection: 'customers', id: learner.id, overrideAccess: true })
  const afterDeletion = await ratingsPage(payload, deckNumber, wiredAuthor.id, undefined)
  const keptView = afterDeletion?.items.find((item) => item.handle === learnerHandle)
  assert.ok(keptView)
  assert.equal(keptView.deleted, true)
  assert.equal(keptView.answer?.text, 'Merci')
  assert.equal(await count('rating-reports', 'rating', shown.id), 1)
  assert.equal(await count('rating-reports', 'rating', thirdRating.id), 0)
  assert.equal(await removeRating(payload, third.id, shown.id).then((r) => r.ok), false)
  // The handle is never given to a new account.
  const newcomer = await payload.create({
    collection: 'customers',
    data: { authUserId: randomUUID(), email: `new-${randomUUID().slice(0, 8)}@example.test` },
  })
  await assert.rejects(chooseHandle(payload, newcomer.id, learnerHandle))

  // The 21st write in a row by one account is limited.
  const writer = await person('writer')
  await followEdition(payload, writer.id, frAddress)
  for (let n = 0; n < 20; n++)
    assert.deepEqual(await saveRating(payload, writer.id, deckNumber, 3, ''), { ok: true })
  assert.deepEqual(await saveRating(payload, writer.id, deckNumber, 3, ''), {
    ok: false,
    error: 'rate_limited',
  })

  // The admin endpoints: verified administrators only, a reason to hide, 404 for a missing rating.
  const api = payloadApi(present(process.env['APP_URL']))
  const field = (value: unknown, key: string): unknown =>
    typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
  const adminPassword = randomBytes(24).toString('hex')
  const adminDoc = await payload.create({
    collection: 'users',
    data: {
      email: `admin-${randomBytes(4).toString('hex')}@example.test`,
      name: 'Admin',
      role: 'admin',
      password: adminPassword,
    },
  })
  const admin = { ...adminDoc, collection: 'users' as const }
  const login = await api('/users/login', {
    method: 'POST',
    body: { email: adminDoc.email, password: adminPassword },
  })
  const adminCookie = `payload-token=${String(field(login.json, 'token'))}`
  const rated = (await ratingsPage(payload, deckNumber, wiredAuthor.id, undefined))?.items.find(
    (item) => item.handle === third.handle,
  )
  assert.ok(rated)
  assert.deepEqual(await reportRating(payload, a.id, rated.id, 'offensive', 'insultes'), {
    ok: true,
  })
  assert.equal(
    (await reportedRatings(payload)).some((e) => e.rating.id === rated.id),
    true,
  )
  const summaryBefore = (await ratingsPage(payload, deckNumber, wiredAuthor.id, undefined))?.summary
  assert.equal(
    (await api(`/ratings/${rated.id}/hide`, { method: 'POST', body: { reason: 'x' } })).status,
    403,
  )
  assert.equal((await api(`/ratings/${rated.id}/dismiss`, { method: 'POST' })).status, 403)
  // A signed-in visitor is not an administrator either.
  const authContext = await getAuth().$context
  const visitorUser = await authContext.internalAdapter.createUser(
    {
      email: `visitor-${randomBytes(4).toString('hex')}@example.test`,
      name: '',
      emailVerified: true,
    },
    { method: 'magic-link' },
  )
  const visitorSession = await authContext.internalAdapter.createSession(visitorUser.id)
  const visitorCookie = `${authContext.authCookies.sessionToken.name}=${visitorSession.token}.${await makeSignature(visitorSession.token, authContext.secret)}`
  for (const action of ['hide', 'dismiss'])
    assert.equal(
      (
        await api(`/ratings/${rated.id}/${action}`, {
          cookie: visitorCookie,
          method: 'POST',
          body: { reason: 'x' },
        })
      ).status,
      403,
      action,
    )
  assert.equal((await store.byId(rated.id))?.hidden, false)
  const noReason = await api(`/ratings/${rated.id}/hide`, {
    cookie: adminCookie,
    method: 'POST',
    body: { reason: ' ' },
  })
  assert.equal(noReason.status, 400)
  assert.equal(field(noReason.json, 'code'), 'reason_required')
  assert.equal(
    (await api('/ratings/999999/dismiss', { cookie: adminCookie, method: 'POST' })).status,
    404,
  )
  assert.equal(
    (
      await api('/ratings/999999/hide', {
        cookie: adminCookie,
        method: 'POST',
        body: { reason: 'x' },
      })
    ).status,
    404,
  )
  // Ignore: the reports are handled, the rating stays visible.
  assert.deepEqual(
    (await api(`/ratings/${rated.id}/dismiss`, { cookie: adminCookie, method: 'POST' })).json,
    { ok: true },
  )
  assert.equal(
    (await reportedRatings(payload)).some((e) => e.rating.id === rated.id),
    false,
  )
  assert.deepEqual(
    (await ratingsPage(payload, deckNumber, wiredAuthor.id, undefined))?.summary,
    summaryBefore,
  )
  // Hide: out of the summary and of the page, its reports handled.
  assert.deepEqual(await reportRating(payload, wiredAuthor.id, rated.id, 'spam', ''), { ok: true })
  assert.deepEqual(
    (
      await api(`/ratings/${rated.id}/hide`, {
        cookie: adminCookie,
        method: 'POST',
        body: { reason: 'Hors sujet' },
      })
    ).json,
    { ok: true },
  )
  const hiddenRating = await payload.findByID({
    collection: 'ratings',
    id: rated.id,
    overrideAccess: true,
  })
  assert.equal(hiddenRating.hidden, true)
  assert.equal(hiddenRating.hiddenReason, 'Hors sujet')
  assert.equal(
    (await reportedRatings(payload)).some((e) => e.rating.id === rated.id),
    false,
  )
  assert.equal(
    (await ratingsPage(payload, deckNumber, wiredAuthor.id, undefined))?.items.some(
      (item) => item.id === rated.id,
    ),
    false,
  )
  // Show again through the collection: back in the summary.
  await payload.update({
    collection: 'ratings',
    id: rated.id,
    data: { hidden: false },
    overrideAccess: true,
  })
  assert.deepEqual(
    (await ratingsPage(payload, deckNumber, wiredAuthor.id, undefined))?.summary,
    summaryBefore,
  )
  // The administrator cannot rewrite a reviewer's text through the collection (field access).
  await payload.update({
    collection: 'ratings',
    id: rated.id,
    data: { body: 'réécrit' },
    user: admin,
    overrideAccess: false,
  })
  assert.notEqual(
    (await payload.findByID({ collection: 'ratings', id: rated.id, overrideAccess: true })).body,
    'réécrit',
  )
  // Hiding through the edit form agrees with the endpoint: the rating's reports are handled too.
  assert.deepEqual(await reportRating(payload, d.id, rated.id, 'spam', ''), { ok: true })
  assert.equal(
    (await reportedRatings(payload)).some((e) => e.rating.id === rated.id),
    true,
  )
  await assert.rejects(
    payload.update({
      collection: 'ratings',
      id: rated.id,
      data: { hidden: true, hiddenReason: ' ' },
      overrideAccess: true,
    }),
  )
  assert.equal(
    (await reportedRatings(payload)).some((e) => e.rating.id === rated.id),
    true,
  )
  await payload.update({
    collection: 'ratings',
    id: rated.id,
    data: { hidden: true, hiddenReason: 'Via la fiche' },
    overrideAccess: true,
  })
  assert.equal(
    (await reportedRatings(payload)).some((e) => e.rating.id === rated.id),
    false,
  )
  // Showing again does not touch the reports (their handling dates stay), and a later report is
  // listed again.
  const handledBefore = await handledAts(rated.id)
  assert.ok(handledBefore.length >= 2)
  assert.ok(handledBefore.every((entry) => entry.handledAt))
  await payload.update({
    collection: 'ratings',
    id: rated.id,
    data: { hidden: false },
    overrideAccess: true,
  })
  assert.deepEqual(await handledAts(rated.id), handledBefore)
  assert.equal(
    (await reportedRatings(payload)).some((e) => e.rating.id === rated.id),
    false,
  )
  assert.deepEqual(await reportRating(payload, c.id, rated.id, 'spam', 'encore'), { ok: true })
  const requeued = (await reportedRatings(payload)).find((e) => e.rating.id === rated.id)
  assert.ok(requeued)
  assert.deepEqual(
    requeued.reports.map((entry) => entry.note),
    ['encore'],
  )

  // The hook runs in the request's transaction: rolled back, the reports stay unhandled.
  const unhandled = async () =>
    (
      await payload.count({
        collection: 'rating-reports',
        where: { rating: { equals: rated.id }, handledAt: { exists: false } },
        overrideAccess: true,
      })
    ).totalDocs
  assert.equal(await unhandled(), 1)
  const txReq = await createLocalReq({}, payload)
  assert.equal(await initTransaction(txReq), true)
  await payload.update({
    collection: 'ratings',
    id: rated.id,
    data: { hidden: true, hiddenReason: 'annulé' },
    req: txReq,
    overrideAccess: true,
  })
  await killTransaction(txReq)
  assert.equal((await store.byId(rated.id))?.hidden, false)
  assert.equal(await unhandled(), 1)

  // Answers and reports count against the same 20 writes as ratings do. The deck's author has
  // written twice so far (one answer, one report): 18 more, then both are limited.
  let accepted = 0
  for (let n = 0; n < 30; n++) {
    const outcome =
      n % 2 === 0
        ? await answerRating(payload, wiredAuthor.id, shown.id, `Merci ${n}`)
        : await reportRating(payload, wiredAuthor.id, shown.id, 'spam', '')
    if (!outcome.ok) {
      assert.equal(outcome.error, 'rate_limited')
      break
    }
    accepted++
  }
  assert.equal(accepted, 18)
  assert.deepEqual(await answerRating(payload, wiredAuthor.id, shown.id, 'encore'), {
    ok: false,
    error: 'rate_limited',
  })
  assert.deepEqual(await reportRating(payload, wiredAuthor.id, shown.id, 'spam', ''), {
    ok: false,
    error: 'rate_limited',
  })
  // Removing an answer is not a counted write.
  assert.deepEqual(await removeRatingAnswer(payload, wiredAuthor.id, shown.id), { ok: true })

  console.log('ratings storage ok')
} finally {
  await closeAuth()
}
