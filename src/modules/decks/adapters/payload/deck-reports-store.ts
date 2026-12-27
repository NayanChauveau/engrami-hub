import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import type {
  DeckReportOutcome,
  DeckReportsStore,
  QueuedDeckReport,
} from '../../application/deck-reports'
import { DECK_REPORT_REASONS, type DeckReportReason } from '../../domain/deck-report'
import { transactionDb } from './transaction-db'

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const id = (value: unknown): number | null => {
  const number = Number(value)
  return value !== null && Number.isSafeInteger(number) ? number : null
}
/** A timestamp as node-postgres gives it (Date or ISO text). */
const date = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'string' ? value : 0)
const reasonOf = (value: unknown): DeckReportReason =>
  DECK_REPORT_REASONS.find((reason) => reason === value) ?? 'other'
const outcomeOf = (value: unknown): DeckReportOutcome | null =>
  value === 'hidden' || value === 'dismissed' ? value : null

const reportOf = (row: Record<string, unknown>): QueuedDeckReport => {
  const handle = row['handle']
  const deckId = row['deck_slug']
  return {
    id: id(row['id']) ?? 0,
    deck: id(row['deck_id']) ?? 0,
    path: typeof handle === 'string' && typeof deckId === 'string' ? { handle, deckId } : null,
    reason: reasonOf(row['reason']),
    work: text(row['work']),
    details: text(row['details']),
    contact: typeof row['contact'] === 'string' ? row['contact'] : null,
    createdAt: date(row['created_at']),
    settledAt: row['settled_at'] === null ? null : date(row['settled_at']),
    outcome: outcomeOf(row['outcome']),
  }
}

// A report with its deck's public path.
const REPORT = sql`
  SELECT r.id, r.deck_id, r.reason, r.work, r.details, r.contact, r.created_at, r.settled_at,
    r.outcome, a.handle, d.deck_id AS deck_slug
  FROM deck_reports r
  JOIN decks d ON d.id = r.deck_id
  LEFT JOIN authors a ON a.id = d.author_id`

/**
 * Deck reports on Postgres through Payload's drizzle. Settling erases the contact in the same
 * statement. With `req`, joins that request's transaction.
 */
export function payloadDeckReportsStore(
  payload: Payload,
  req?: Partial<PayloadRequest>,
): DeckReportsStore {
  const database = () => transactionDb(payload, req)
  const run = async (query: ReturnType<typeof sql>) => (await database()).execute(query)
  return {
    async add({ deck, reason, work, details, contact, at }) {
      const stamp = at.toISOString()
      const row = (
        await run(
          sql`INSERT INTO deck_reports (deck_id, reason, work, details, contact, created_at, updated_at)
            VALUES (${deck}, ${reason}, ${work}, ${details}, ${contact}, ${stamp}, ${stamp}) RETURNING id`,
        )
      ).rows[0]
      return id(row?.['id']) ?? 0
    },
    async byId(reportId) {
      const row = (await run(sql`${REPORT} WHERE r.id = ${reportId}`)).rows[0]
      return row ? reportOf(row) : null
    },
    async open() {
      const result = await run(
        sql`${REPORT} WHERE r.settled_at IS NULL ORDER BY r.created_at, r.id`,
      )
      return result.rows.map(reportOf)
    },
    async settle(reportId, outcome, at) {
      const stamp = at.toISOString()
      const result = await run(
        sql`UPDATE deck_reports SET settled_at = ${stamp}, outcome = ${outcome}, contact = NULL, updated_at = ${stamp}
          WHERE id = ${reportId} AND settled_at IS NULL RETURNING id`,
      )
      return result.rows.length > 0
    },
    async settleDeck(deck, outcome, at) {
      const stamp = at.toISOString()
      const result = await run(
        sql`UPDATE deck_reports SET settled_at = ${stamp}, outcome = ${outcome}, contact = NULL, updated_at = ${stamp}
          WHERE deck_id = ${deck} AND settled_at IS NULL RETURNING id`,
      )
      return result.rows.length
    },
    // The purge by age (scripts/qualite/conservation.mjs): contacts, then settled reports.
    async purge({ contactsBefore, settledBefore }) {
      const cutoff = {
        contacts: contactsBefore.toISOString(),
        settled: settledBefore.toISOString(),
      }
      const contacts = await run(
        sql`UPDATE deck_reports SET contact = NULL
          WHERE contact IS NOT NULL AND created_at < ${cutoff.contacts} RETURNING id`,
      )
      const reports = await run(
        sql`DELETE FROM deck_reports
          WHERE settled_at IS NOT NULL AND settled_at < ${cutoff.settled} RETURNING id`,
      )
      return { contacts: contacts.rows.length, reports: reports.rows.length }
    },
  }
}
