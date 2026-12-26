import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  cleanText,
  ratingsUseCases,
  type Permission,
  type PublicIdentity,
  type RatingsStore,
  type RatingSubject,
  type StoredRating,
  type StoredReport,
} from '../src/modules/decks/application/ratings'
import { deckRatingSubjects } from '../src/modules/decks/application/deck-ratings'
import type { DeckStatus } from '../src/modules/decks/domain/status'
import { payloadDeckRatingFacts } from '../src/modules/decks/adapters/payload/deck-rating-facts'
import type { Payload } from 'payload'

const OWNER = 9
const SUBJECT = 10
const NOW = new Date('2026-12-24T10:00:00Z')

/** The ratings store and subjects in memory, with the uniqueness rules of the Postgres store. */
function fixture() {
  const changed: number[] = []
  const ratings: StoredRating[] = []
  const reports: (StoredReport & { rating: number; person: number; handled: boolean })[] = []
  const subjects = new Map<number, RatingSubject>([
    [SUBJECT, { ownerPerson: OWNER, visible: true }],
  ])
  const permissions = new Map<number, Permission>()
  const identities = new Map<number, PublicIdentity | null>()
  const limit = { writes: 0, max: Infinity }
  let nextId = 1
  let clock = 0

  const store: RatingsStore = {
    ofPerson: async (subject, person) =>
      ratings.find((r) => r.subject === subject && r.person === person) ?? null,
    byId: async (id) => ratings.find((r) => r.id === id) ?? null,
    async save({ subject, person, nameId, stars, body, at }) {
      const found = ratings.find((r) => r.subject === subject && r.person === person)
      if (found) Object.assign(found, { nameId, stars, body, updatedAt: at })
      else {
        const handle = identities.get(person)?.handle ?? `p${person}`
        ratings.push({
          id: nextId++,
          subject,
          person,
          nameId,
          handle,
          stars,
          body,
          answer: null,
          answeredAt: null,
          hidden: false,
          createdAt: at,
          updatedAt: at,
        })
      }
    },
    async remove(id) {
      for (let i = reports.length - 1; i >= 0; i--)
        if (reports[i]?.rating === id) reports.splice(i, 1)
      const index = ratings.findIndex((r) => r.id === id)
      if (index >= 0) ratings.splice(index, 1)
    },
    async setAnswer(id, answer, at) {
      const found = ratings.find((r) => r.id === id)
      if (found) Object.assign(found, { answer, answeredAt: at })
    },
    list: async (subject, { offset, limit: size, exceptPerson }) =>
      ratings
        .filter(
          (r) =>
            r.subject === subject &&
            !r.hidden &&
            (exceptPerson === null || r.person !== exceptPerson),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id)
        .slice(offset, offset + size),
    async summary(subject) {
      const visible = ratings.filter((r) => r.subject === subject && !r.hidden)
      const total = visible.reduce((sum, r) => sum + r.stars, 0)
      return { average: visible.length ? total / visible.length : 0, count: visible.length }
    },
    async report({ rating, person, reason, note, at }) {
      if (!reports.some((r) => r.rating === rating && r.person === person))
        reports.push({ rating, person, reason, note, at, handled: false })
    },
    reportedBy: async (person, ids) =>
      new Set(
        reports.filter((r) => r.person === person && ids.includes(r.rating)).map((r) => r.rating),
      ),
    reported: async () =>
      ratings.flatMap((rating) => {
        const open = reports.filter((r) => r.rating === rating.id && !r.handled)
        return open.length ? [{ rating, reports: open }] : []
      }),
    async hide(id) {
      const found = ratings.find((r) => r.id === id)
      if (!found) return false
      found.hidden = true
      for (const r of reports) if (r.rating === id) r.handled = true
      return true
    },
    async dismiss(id) {
      if (!ratings.some((r) => r.id === id)) return false
      for (const r of reports) if (r.rating === id) r.handled = true
      return true
    },
    async forgetPerson(person) {
      for (let i = reports.length - 1; i >= 0; i--)
        if (reports[i]?.person === person) reports.splice(i, 1)
      for (const r of ratings) if (r.person === person) r.person = null
    },
  }
  const useCases = ratingsUseCases({
    store,
    subjects: {
      canReview: async (person, subject) =>
        subjects.has(subject) ? (permissions.get(person) ?? 'ok') : 'no_subject',
      publicIdentity: async (person) =>
        identities.has(person)
          ? (identities.get(person) ?? null)
          : { nameId: person, handle: `p${person}` },
      subject: async (subject) => subjects.get(subject) ?? null,
    },
    allowWrite: () => ++limit.writes <= limit.max,
    now: () => new Date(NOW.getTime() + clock++ * 1000),
    changed: async (subject) => {
      changed.push(subject)
    },
  })
  return { changed, useCases, ratings, reports, subjects, permissions, identities, limit }
}

const ok = { ok: true }
const refused = (error: string) => ({ ok: false, error })

void test('ratings: cleanText keeps line breaks, drops controls, trims', () => {
  assert.equal(cleanText('  a\r\nb\rc\u0007\t '), 'a\nb\nc')
  assert.equal(cleanText(42), '')
})

void test('ratings: a follower with a handle rates 1 to 5, a rating alone allowed', async () => {
  const { useCases, ratings } = fixture()
  assert.deepEqual(await useCases.save(2, SUBJECT, 5, ''), ok)
  assert.equal(ratings[0]?.stars, 5)
  for (const stars of [0, 6, 2.5, '4', null, NaN])
    assert.deepEqual(await useCases.save(2, SUBJECT, stars, ''), refused('invalid_rating'))
  assert.equal(ratings.length, 1)
})

void test('ratings: 1000 characters after cleaning pass, 1001 do not; \\r\\n counts once', async () => {
  const { useCases } = fixture()
  assert.deepEqual(await useCases.save(2, SUBJECT, 4, 'x'.repeat(1000)), ok)
  assert.deepEqual(await useCases.save(2, SUBJECT, 4, 'x'.repeat(1001)), refused('too_long'))
  assert.deepEqual(
    await useCases.save(2, SUBJECT, 4, 'x'.repeat(499) + '\r\n' + 'x'.repeat(500)),
    ok,
  )
  assert.deepEqual(
    await useCases.save(2, SUBJECT, 4, 'x'.repeat(500) + '\r\n' + 'x'.repeat(500)),
    refused('too_long'),
  )
})

void test('ratings: not following, own subject, no subject, no handle are refused', async () => {
  const { useCases, permissions, identities, ratings } = fixture()
  permissions.set(3, 'not_following')
  permissions.set(OWNER, 'own_subject')
  identities.set(4, null)
  assert.deepEqual(await useCases.save(3, SUBJECT, 5, ''), refused('not_following'))
  assert.deepEqual(await useCases.save(OWNER, SUBJECT, 5, ''), refused('own_subject'))
  assert.deepEqual(await useCases.save(2, 404, 5, ''), refused('no_subject'))
  assert.deepEqual(await useCases.save(4, SUBJECT, 5, ''), refused('no_identity'))
  assert.equal(ratings.length, 0)
})

void test('ratings: saving again edits the same rating; a hidden one stays hidden, the answer stays', async () => {
  const { useCases, ratings } = fixture()
  await useCases.save(2, SUBJECT, 5, 'Bien')
  const id = ratings[0]?.id ?? 0
  await useCases.answer(OWNER, id, 'Merci')
  assert.deepEqual(await useCases.hide(id, 'abus'), ok)
  assert.deepEqual(await useCases.save(2, SUBJECT, 3, 'Moyen'), ok)
  assert.equal(ratings.length, 1)
  assert.equal(ratings[0]?.stars, 3)
  assert.equal(ratings[0].body, 'Moyen')
  assert.equal(ratings[0].hidden, true)
  assert.equal(ratings[0].answer, 'Merci')
})

void test('ratings: the reviewer deletes at any time, even unfollowed; nobody else can', async () => {
  const { useCases, ratings, permissions } = fixture()
  await useCases.save(2, SUBJECT, 5, '')
  const id = ratings[0]?.id ?? 0
  permissions.set(2, 'not_following')
  assert.deepEqual(await useCases.remove(3, id), refused('not_found'))
  assert.deepEqual(await useCases.remove(OWNER, id), refused('not_found'))
  assert.equal(ratings.length, 1)
  assert.deepEqual(await useCases.remove(2, id), ok)
  assert.equal(ratings.length, 0)
  assert.deepEqual(await useCases.remove(2, id), refused('not_found'))
})

void test('ratings: only the owner answers, once, edits and deletes; empty or 1001 refused', async () => {
  const { useCases, ratings, subjects } = fixture()
  await useCases.save(2, SUBJECT, 5, '')
  const id = ratings[0]?.id ?? 0
  assert.deepEqual(await useCases.answer(3, id, 'x'), refused('not_owner'))
  assert.deepEqual(await useCases.answer(OWNER, 404, 'x'), refused('not_found'))
  assert.deepEqual(await useCases.answer(OWNER, id, '  '), refused('empty_answer'))
  assert.deepEqual(await useCases.answer(OWNER, id, 'x'.repeat(1001)), refused('too_long'))
  assert.deepEqual(await useCases.answer(OWNER, id, 'x'.repeat(1000)), ok)
  assert.equal(ratings[0]?.answer?.length, 1000)
  assert.deepEqual(await useCases.answer(OWNER, id, 'Merci'), ok)
  assert.deepEqual(await useCases.answer(OWNER, id, 'Merci encore'), ok)
  assert.equal(ratings[0].answer, 'Merci encore')
  assert.ok(ratings[0].answeredAt)
  assert.deepEqual(await useCases.removeAnswer(3, id), refused('not_owner'))
  assert.deepEqual(await useCases.removeAnswer(OWNER, id), ok)
  assert.equal(ratings[0].answer, null)
  assert.equal(ratings[0].answeredAt, null)
  subjects.set(SUBJECT, { ownerPerson: OWNER, visible: false })
  assert.deepEqual(await useCases.answer(OWNER, id, 'Merci'), refused('not_found'))
  subjects.set(SUBJECT, { ownerPerson: OWNER, visible: true })
  await useCases.hide(id, 'abus')
  assert.deepEqual(await useCases.answer(OWNER, id, 'Merci'), refused('not_found'))
})

void test('ratings: the owner deletes their answer even when the review is hidden', async () => {
  const { useCases, ratings, subjects } = fixture()
  await useCases.save(2, SUBJECT, 5, '')
  const id = ratings[0]?.id ?? 0
  await useCases.answer(OWNER, id, 'Merci')
  await useCases.hide(id, 'abus')
  assert.deepEqual(await useCases.removeAnswer(3, id), refused('not_owner'))
  assert.deepEqual(await useCases.removeAnswer(OWNER, 404), refused('not_found'))
  assert.deepEqual(await useCases.removeAnswer(OWNER, id), ok)
  assert.equal(ratings[0]?.answer, null)
  assert.equal(ratings[0].answeredAt, null)
  // A subject that is no longer shown still hides everything.
  await useCases.answer(OWNER, id, 'x')
  subjects.set(SUBJECT, { ownerPerson: OWNER, visible: false })
  assert.deepEqual(await useCases.removeAnswer(OWNER, id), refused('not_found'))
})

void test('ratings: report once by anyone but the reviewer; reasons and the 500 note', async () => {
  const { useCases, ratings, reports, subjects } = fixture()
  await useCases.save(2, SUBJECT, 1, 'Nul')
  const id = ratings[0]?.id ?? 0
  assert.deepEqual(await useCases.report(2, id, 'spam', ''), refused('own_rating'))
  assert.deepEqual(await useCases.report(3, id, 'rude', ''), refused('invalid_reason'))
  assert.deepEqual(await useCases.report(3, id, 'other', ' '), refused('reason_required'))
  assert.deepEqual(await useCases.report(3, id, 'spam', 'x'.repeat(501)), refused('too_long'))
  assert.deepEqual(await useCases.report(3, 404, 'spam', ''), refused('not_found'))
  assert.deepEqual(await useCases.report(3, id, 'spam', 'x'.repeat(500)), ok)
  assert.deepEqual(await useCases.report(3, id, 'offensive', ''), ok)
  assert.equal(reports.length, 1)
  assert.equal(reports[0]?.reason, 'spam')
  subjects.set(SUBJECT, { ownerPerson: OWNER, visible: false })
  assert.deepEqual(await useCases.report(4, id, 'spam', ''), refused('not_found'))
  subjects.set(SUBJECT, { ownerPerson: OWNER, visible: true })
  await useCases.hide(id, 'abus')
  assert.deepEqual(await useCases.report(4, id, 'spam', ''), refused('not_found'))
})

void test('ratings: refused writes do not use the rate limit', async () => {
  const { useCases, ratings, permissions, identities, limit } = fixture()
  permissions.set(3, 'not_following')
  permissions.set(OWNER, 'own_subject')
  identities.set(4, null)
  await useCases.save(2, SUBJECT, 5, '')
  const id = ratings[0]?.id ?? 0
  const spent = limit.writes
  assert.equal(spent, 1)
  // save
  for (const [person, stars, body] of [
    [2, 0, ''],
    [2, 5, 'x'.repeat(1001)],
    [3, 5, ''],
    [OWNER, 5, ''],
    [4, 5, ''],
  ] as const)
    assert.equal((await useCases.save(person, SUBJECT, stars, body)).ok, false)
  assert.equal((await useCases.save(2, 404, 5, '')).ok, false)
  // answer
  assert.equal((await useCases.answer(3, id, 'x')).ok, false)
  assert.equal((await useCases.answer(OWNER, 404, 'x')).ok, false)
  assert.equal((await useCases.answer(OWNER, id, ' ')).ok, false)
  assert.equal((await useCases.answer(OWNER, id, 'x'.repeat(1001))).ok, false)
  // report
  assert.equal((await useCases.report(2, id, 'spam', '')).ok, false)
  assert.equal((await useCases.report(3, id, 'rude', '')).ok, false)
  assert.equal((await useCases.report(3, id, 'other', '')).ok, false)
  assert.equal((await useCases.report(3, id, 'spam', 'x'.repeat(501))).ok, false)
  assert.equal((await useCases.report(3, 404, 'spam', '')).ok, false)
  assert.equal(limit.writes, spent)
})

void test('ratings: 20 writes per person, deletions not counted', async () => {
  const { useCases, ratings, limit } = fixture()
  await useCases.save(2, SUBJECT, 5, '')
  const id = ratings[0]?.id ?? 0
  limit.max = limit.writes
  assert.deepEqual(await useCases.save(3, SUBJECT, 5, ''), refused('rate_limited'))
  assert.deepEqual(await useCases.answer(OWNER, id, 'Merci'), refused('rate_limited'))
  assert.deepEqual(await useCases.report(3, id, 'spam', ''), refused('rate_limited'))
  assert.deepEqual(await useCases.remove(2, id), ok)
})

void test('ratings: page — summary, own rating first and out of the list, newest first, 20 a page', async () => {
  const { useCases, ratings } = fixture()
  for (let person = 100; person < 145; person++)
    await useCases.save(person, SUBJECT, 4, `c${person}`)
  await useCases.save(2, SUBJECT, 2, 'mine')
  const page = await useCases.page(SUBJECT, 2, undefined)
  assert.ok(page)
  assert.equal(page.summary.count, 46)
  assert.equal(page.own?.id, ratings.find((r) => r.person === 2)?.id)
  assert.equal(page.items.length, 20)
  assert.equal(page.pageCount, 3)
  assert.equal(page.page, 1)
  assert.equal(page.permission, 'ok')
  assert.equal(page.items[0]?.handle, 'p144')
  assert.ok(page.items.every((item) => item.id !== page.own?.id))
  const last = await useCases.page(SUBJECT, 2, '3')
  assert.equal(last?.items.length, 5)
  assert.equal(last.items.at(-1)?.handle, 'p100')
})

void test('ratings: page — garbage or too large page numbers', async () => {
  const { useCases } = fixture()
  for (let person = 100; person < 145; person++) await useCases.save(person, SUBJECT, 4, '')
  for (const raw of ['abc', '0', '-1', '1.5', '1234567', undefined])
    assert.equal((await useCases.page(SUBJECT, null, raw))?.page, 1, String(raw))
  const last = await useCases.page(SUBJECT, null, '999')
  assert.equal(last?.page, 3)
  assert.equal(last.items.length, 5)
  const none = fixture()
  none.subjects.set(11, { ownerPerson: null, visible: true })
  const empty = await none.useCases.page(11, null, '999')
  assert.equal(empty?.page, 1)
  assert.equal(empty.pageCount, 0)
})

void test('ratings: page — hidden ratings left out of the list and the average, shown to their reviewer', async () => {
  const { useCases, ratings } = fixture()
  await useCases.save(2, SUBJECT, 1, 'rude')
  await useCases.save(3, SUBJECT, 5, 'bien')
  await useCases.hide(ratings[0]?.id ?? 0, 'abus')
  const mine = await useCases.page(SUBJECT, 2, undefined)
  assert.equal(mine?.own?.hidden, true)
  assert.equal(mine.summary.count, 1)
  assert.equal(mine.summary.average, 5)
  assert.equal(mine.pageCount, 1)
  assert.equal(mine.own.canReport, false)
  const other = await useCases.page(SUBJECT, 3, undefined)
  assert.equal(other?.own?.handle, 'p3')
  assert.equal(other.items.length, 0)
  const anyone = await useCases.page(SUBJECT, 4, undefined)
  assert.deepEqual(
    anyone?.items.map((i) => i.handle),
    ['p3'],
  )
})

void test('ratings: page — permission per viewer and null for a hidden or missing subject', async () => {
  const { useCases, permissions, identities, subjects } = fixture()
  permissions.set(3, 'not_following')
  permissions.set(OWNER, 'own_subject')
  identities.set(4, null)
  assert.equal((await useCases.page(SUBJECT, null, undefined))?.permission, 'signed_out')
  assert.equal((await useCases.page(SUBJECT, 2, undefined))?.permission, 'ok')
  assert.equal((await useCases.page(SUBJECT, 3, undefined))?.permission, 'not_following')
  assert.equal((await useCases.page(SUBJECT, OWNER, undefined))?.permission, 'own_subject')
  assert.equal((await useCases.page(SUBJECT, 4, undefined))?.permission, 'no_identity')
  assert.equal(await useCases.page(404, 2, undefined), null)
  subjects.set(SUBJECT, { ownerPerson: OWNER, visible: false })
  assert.equal(await useCases.page(SUBJECT, 2, undefined), null)
})

void test('ratings: a reviewer whose account is gone: deleted, still reportable and answerable', async () => {
  const { useCases, ratings, subjects } = fixture()
  await useCases.save(2, SUBJECT, 4, 'Bien')
  const id = ratings[0]?.id ?? 0
  await useCases.answer(OWNER, id, 'Merci')
  await useCases.forgetPerson(2)
  const forOwner = await useCases.page(SUBJECT, OWNER, undefined)
  const item = forOwner?.items[0]
  assert.equal(item?.deleted, true)
  assert.equal(item.canAnswer, true)
  assert.equal(item.canReport, true)
  assert.deepEqual(item.answer, { text: 'Merci', at: ratings[0]?.answeredAt, ownerGone: false })
  const forOther = await useCases.page(SUBJECT, 3, undefined)
  assert.equal(forOther?.items[0]?.canReport, true)
  assert.equal(forOther.items[0].canAnswer, false)
  assert.equal((await useCases.page(SUBJECT, null, undefined))?.items[0]?.canReport, false)
  assert.deepEqual(await useCases.report(3, id, 'spam', ''), ok)
  assert.equal((await useCases.page(SUBJECT, 3, undefined))?.items[0]?.reported, true)
  // Once reported, the reporter is no longer offered the form again.
  assert.equal((await useCases.page(SUBJECT, 3, undefined))?.items[0]?.canReport, false)
  subjects.set(SUBJECT, { ownerPerson: null, visible: true })
  assert.equal((await useCases.page(SUBJECT, 3, undefined))?.items[0]?.answer?.ownerGone, true)
})

void test('ratings: hide needs a reason; hide and dismiss of a missing rating are not_found', async () => {
  const { useCases, ratings } = fixture()
  await useCases.save(2, SUBJECT, 4, 'Bien')
  const id = ratings[0]?.id ?? 0
  await useCases.report(3, id, 'spam', '')
  assert.equal((await useCases.reported()).length, 1)
  assert.deepEqual(await useCases.hide(id, '  '), refused('reason_required'))
  assert.deepEqual(await useCases.hide(id, undefined), refused('reason_required'))
  assert.deepEqual(await useCases.hide(404, 'abus'), refused('not_found'))
  assert.deepEqual(await useCases.dismiss(404), refused('not_found'))
  assert.deepEqual(await useCases.dismiss(id), ok)
  assert.equal((await useCases.reported()).length, 0)
  assert.deepEqual(await useCases.hide(id, 'abus'), ok)
  assert.equal(ratings[0]?.hidden, true)
})

void test('ratings: the admin reason is cleaned and capped at 1000 characters', async () => {
  const { useCases, ratings } = fixture()
  await useCases.save(2, SUBJECT, 4, 'Bien')
  const id = ratings[0]?.id ?? 0
  assert.deepEqual(await useCases.hide(id, 'x'.repeat(1001)), refused('too_long'))
  assert.equal(ratings[0]?.hidden, false)
  assert.deepEqual(await useCases.hide(id, 'x'.repeat(999) + '\r\n '), ok)
  assert.equal(ratings[0].hidden, true)
})

void test('deck ratings: approved only, author before follower, identity from the authors entry', async () => {
  const decks = new Map<number, { status: DeckStatus; ownerPerson: number | null }>([
    [1, { status: 'approved', ownerPerson: 5 }],
    [2, { status: 'pending', ownerPerson: 5 }],
    [3, { status: 'hidden', ownerPerson: 5 }],
  ])
  const subjects = deckRatingSubjects({
    deck: async (id) => decks.get(id) ?? null,
    follows: async (person) => person === 5 || person === 6,
    author: async (person) => (person === 6 ? { id: 7, handle: 'bob' } : null),
  })

  for (const id of [2, 3]) {
    assert.equal(await subjects.canReview(6, id), 'no_subject')
    assert.equal((await subjects.subject(id))?.visible, false)
  }
  assert.equal(await subjects.canReview(6, 99), 'no_subject')
  assert.equal(await subjects.subject(99), null)
  assert.deepEqual(await subjects.subject(1), { ownerPerson: 5, visible: true })
  assert.equal(await subjects.canReview(5, 1), 'own_subject')
  assert.equal(await subjects.canReview(8, 1), 'not_following')
  assert.equal(await subjects.canReview(6, 1), 'ok')
  assert.deepEqual(await subjects.publicIdentity(6), { nameId: 7, handle: 'bob' })
  assert.equal(await subjects.publicIdentity(8), null)
})

void test('deck rating facts: an unknown status is read as hidden, a known one as it is', async () => {
  const rows: Record<string, unknown>[] = []
  const payload = {
    db: { sessions: {}, drizzle: { execute: async () => ({ rows }) } },
  } as unknown as Payload
  const facts = payloadDeckRatingFacts(payload)
  rows.splice(0, rows.length, { status: 'archived-by-mistake', customer_id: '5' })
  assert.deepEqual(await facts.deck(1), { status: 'hidden', ownerPerson: 5 })
  rows.splice(0, rows.length, { status: 'approved', customer_id: null })
  assert.deepEqual(await facts.deck(1), { status: 'approved', ownerPerson: null })
  rows.splice(0)
  assert.equal(await facts.deck(1), null)
})

void test('ratings: a saved, deleted or hidden rating tells the subject changed', async () => {
  const { useCases, ratings, changed } = fixture()
  await useCases.save(2, SUBJECT, 4, '')
  const id = ratings[0]?.id ?? 0
  await useCases.hide(id, 'abus')
  await useCases.remove(2, id)
  assert.deepEqual(changed, [SUBJECT, SUBJECT, SUBJECT])
  // Refused actions change nothing.
  await useCases.hide(999, 'abus')
  await useCases.remove(2, 999)
  assert.equal(changed.length, 3)
})
