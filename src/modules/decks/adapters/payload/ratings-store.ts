import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import {
  REPORT_REASONS,
  type RatingsStore,
  type ReportReason,
  type StoredRating,
  type StoredReport,
} from '../../application/ratings'

/** The table a rating's `name` points to: the only name table the store knows. */
const NAMES = sql.raw('authors')

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const id = (value: unknown): number | null => {
  const number = Number(value)
  return value !== null && Number.isSafeInteger(number) ? number : null
}
/** A timestamp as node-postgres gives it (Date or ISO text). */
const date = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'string' ? value : 0)
const nullableDate = (value: unknown): Date | null => (value === null ? null : date(value))
const reasonOf = (value: unknown): ReportReason =>
  REPORT_REASONS.find((reason) => reason === value) ?? 'other'

const ratingOf = (row: Record<string, unknown>): StoredRating => ({
  id: id(row['id']) ?? 0,
  subject: id(row['subject_id']) ?? 0,
  person: id(row['person_id']),
  nameId: id(row['name_id']) ?? 0,
  handle: text(row['handle']),
  // `stars` is a numeric column: node-postgres gives text.
  stars: Number(row['stars']),
  body: text(row['body']),
  answer: typeof row['answer'] === 'string' ? row['answer'] : null,
  answeredAt: nullableDate(row['answered_at']),
  hidden: row['hidden'] === true,
  createdAt: date(row['created_at']),
  updatedAt: date(row['updated_at']),
})

const reportOf = (value: unknown): StoredReport => {
  const row = typeof value === 'object' && value !== null ? value : {}
  return {
    reason: reasonOf(Reflect.get(row, 'reason')),
    note: text(Reflect.get(row, 'note')),
    at: date(Reflect.get(row, 'at')),
  }
}

// A rating with the handle of its name.
const RATING = sql`
  SELECT r.id, r.subject_id, r.person_id, r.name_id, a.handle, r.stars, r.body, r.answer,
    r.answered_at, r.hidden, r.created_at, r.updated_at
  FROM ratings r
  JOIN ${NAMES} a ON a.id = r.name_id`

/**
 * Ratings on Postgres through Payload's drizzle. The unique (subject, person) index makes
 * `INSERT … ON CONFLICT DO UPDATE` one row under concurrent saves. Each multi-table change is one
 * statement. With `req`, joins that request's transaction.
 */
export function payloadRatingsStore(payload: Payload, req?: Partial<PayloadRequest>): RatingsStore {
  const database = async () => {
    const transaction = req?.transactionID === undefined ? undefined : await req.transactionID
    const session: unknown =
      transaction === undefined ? undefined : Reflect.get(Object(payload.db.sessions), transaction)
    return (
      (Reflect.get(Object(session), 'db') as typeof payload.db.drizzle | undefined) ??
      payload.db.drizzle
    )
  }
  const one = async (query: ReturnType<typeof sql>) => {
    const row = (await (await database()).execute(query)).rows[0]
    return row ? ratingOf(row) : null
  }
  return {
    ofPerson: (subject, person) =>
      one(sql`${RATING} WHERE r.subject_id = ${subject} AND r.person_id = ${person}`),
    byId: (ratingId) => one(sql`${RATING} WHERE r.id = ${ratingId}`),
    async save({ subject, person, nameId, stars, body, at }) {
      const stamp = at.toISOString()
      await (
        await database()
      ).execute(
        sql`INSERT INTO ratings (subject_id, person_id, name_id, stars, body, hidden, created_at, updated_at)
          VALUES (${subject}, ${person}, ${nameId}, ${stars}, ${body}, false, ${stamp}, ${stamp})
          ON CONFLICT (subject_id, person_id)
          DO UPDATE SET stars = EXCLUDED.stars, body = EXCLUDED.body, updated_at = EXCLUDED.updated_at`,
      )
    },
    async remove(ratingId) {
      await (
        await database()
      ).execute(
        sql`WITH gone AS (DELETE FROM rating_reports WHERE rating_id = ${ratingId})
          DELETE FROM ratings WHERE id = ${ratingId}`,
      )
    },
    async setAnswer(ratingId, answer, at) {
      await (
        await database()
      ).execute(
        sql`UPDATE ratings SET answer = ${answer}, answered_at = ${at?.toISOString() ?? null} WHERE id = ${ratingId}`,
      )
    },
    async list(subject, { offset, limit, exceptPerson }) {
      const result = await (
        await database()
      ).execute(
        sql`${RATING}
          WHERE r.subject_id = ${subject} AND r.hidden IS NOT TRUE
            AND (${exceptPerson}::integer IS NULL OR r.person_id IS DISTINCT FROM ${exceptPerson}::integer)
          ORDER BY r.created_at DESC, r.id DESC
          LIMIT ${limit} OFFSET ${offset}`,
      )
      return result.rows.map(ratingOf)
    },
    async summary(subject) {
      const result = await (
        await database()
      ).execute(
        sql`SELECT avg(stars) AS average, count(*) AS count FROM ratings WHERE subject_id = ${subject} AND hidden IS NOT TRUE`,
      )
      const row = result.rows[0]
      return { average: Number(row?.['average'] ?? 0), count: Number(row?.['count'] ?? 0) }
    },
    async report({ rating, person, reason, note, at }) {
      const stamp = at.toISOString()
      await (
        await database()
      ).execute(
        sql`INSERT INTO rating_reports (rating_id, person_id, reason, note, created_at, updated_at)
          VALUES (${rating}, ${person}, ${reason}, ${note}, ${stamp}, ${stamp})
          ON CONFLICT (rating_id, person_id) DO NOTHING`,
      )
    },
    async reportedBy(person, ratings) {
      if (ratings.length === 0) return new Set()
      const result = await (
        await database()
      ).execute(
        sql`SELECT rating_id FROM rating_reports WHERE person_id = ${person} AND rating_id IN (${sql.join(
          ratings.map((rating) => sql`${rating}`),
          sql`, `,
        )})`,
      )
      return new Set(result.rows.map((row) => id(row['rating_id'])).filter((n) => n !== null))
    },
    async reported() {
      const result = await (
        await database()
      ).execute(
        sql`SELECT x.*, unhandled.reports FROM (${RATING}) x
          JOIN LATERAL (
            SELECT json_agg(json_build_object('reason', q.reason, 'note', coalesce(q.note, ''), 'at', q.created_at) ORDER BY q.created_at, q.id) AS reports,
              min(q.created_at) AS oldest
            FROM rating_reports q WHERE q.rating_id = x.id AND q.handled_at IS NULL
          ) unhandled ON unhandled.reports IS NOT NULL
          ORDER BY unhandled.oldest, x.id`,
      )
      return result.rows.map((row) => {
        const reports: unknown = row['reports']
        return {
          rating: ratingOf(row),
          reports: Array.isArray(reports) ? reports.map(reportOf) : [],
        }
      })
    },
    async hide(ratingId, reason, at) {
      const stamp = at.toISOString()
      const result = await (
        await database()
      ).execute(
        sql`WITH hidden AS (
            UPDATE ratings SET hidden = true, hidden_reason = ${reason}, updated_at = ${stamp}
            WHERE id = ${ratingId} RETURNING id
          ), handled AS (
            UPDATE rating_reports SET handled_at = ${stamp}
            WHERE rating_id IN (SELECT id FROM hidden) AND handled_at IS NULL
          )
          SELECT id FROM hidden`,
      )
      return result.rows.length > 0
    },
    async dismiss(ratingId, at) {
      const stamp = at.toISOString()
      const result = await (
        await database()
      ).execute(
        sql`WITH found AS (SELECT id FROM ratings WHERE id = ${ratingId}),
          handled AS (
            UPDATE rating_reports SET handled_at = ${stamp}
            WHERE rating_id IN (SELECT id FROM found) AND handled_at IS NULL
          )
          SELECT id FROM found`,
      )
      return result.rows.length > 0
    },
    async forgetPerson(person) {
      await (
        await database()
      ).execute(
        sql`WITH gone AS (DELETE FROM rating_reports WHERE person_id = ${person})
          UPDATE ratings SET person_id = NULL WHERE person_id = ${person}`,
      )
    },
  }
}
