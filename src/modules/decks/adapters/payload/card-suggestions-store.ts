import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import type {
  CardSuggestionsStore,
  ReportResult,
  SuggestionTarget,
} from '../../application/card-suggestions'
import { transactionDb } from './transaction-db'

const id = (value: unknown): number | null => {
  const number = Number(value)
  return value !== null && value !== undefined && Number.isSafeInteger(number) ? number : null
}
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const stamp = (date: Date) => date.toISOString()

/**
 * Card suggestions and account blocks on Postgres through Payload's drizzle. The limits are
 * counted here, on the rows' `created_at`, so they hold across deploys. With `req`, joins that
 * request's transaction.
 */
export function payloadCardSuggestionsStore(
  payload: Payload,
  req?: Partial<PayloadRequest>,
): CardSuggestionsStore {
  const run = async (query: ReturnType<typeof sql>) =>
    (await transactionDb(payload, req)).execute(query)
  return {
    async target({ handle, deckId }, edition): Promise<SuggestionTarget | null> {
      // Published and not hidden: `approved`. The name is the edition's, as the deck page shows it.
      const row = (
        await run(
          sql`SELECT d.id AS deck, e.id AS edition, e.code, v.version, v.summary->>'name' AS name
            FROM decks d
            JOIN authors a ON a.id = d.author_id
            JOIN editions e ON e.deck_id = d.id AND e.code = ${edition}
            JOIN versions v ON v.id = e.latest_version_id
            WHERE a.handle = ${handle} AND d.deck_id = ${deckId} AND d.status = 'approved'`,
        )
      ).rows[0]
      const deck = id(row?.['deck'])
      const found = id(row?.['edition'])
      if (!row || deck === null || found === null) return null
      return {
        deck,
        edition: found,
        code: text(row['code']),
        deckName: text(row['name']),
        version: text(row['version']),
      }
    },
    async isBlocked(customer) {
      return (
        (await run(sql`SELECT 1 FROM suggestion_blocks WHERE customer_id = ${customer}`)).rows
          .length > 0
      )
    },
    async usage(customer, deck, at) {
      const hour = stamp(new Date(at.getTime() - 3_600_000))
      const day = stamp(new Date(at.getTime() - 86_400_000))
      const row = (
        await run(
          sql`SELECT
              count(*) FILTER (WHERE customer_id = ${customer} AND created_at > ${hour}) AS account_hour,
              count(*) FILTER (WHERE customer_id = ${customer}) AS account_day,
              count(*) FILTER (WHERE deck_id = ${deck}) AS deck_day
            FROM card_suggestions
            WHERE created_at > ${day} AND (customer_id = ${customer} OR deck_id = ${deck})`,
        )
      ).rows[0]
      return {
        accountHour: id(row?.['account_hour']) ?? 0,
        accountDay: id(row?.['account_day']) ?? 0,
        deckDay: id(row?.['deck_day']) ?? 0,
      }
    },
    async add({ deck, edition, version, guid, field, customer, reportTokenHash, at }) {
      const now = stamp(at)
      const row = (
        await run(
          sql`INSERT INTO card_suggestions
              (deck_id, edition, version, guid, field, customer_id, report_token_hash, created_at, updated_at)
            VALUES (${deck}, ${edition}, ${version}, ${guid}, ${field}, ${customer}, ${reportTokenHash}, ${now}, ${now})
            RETURNING id`,
        )
      ).rows[0]
      return id(row?.['id']) ?? 0
    },
    async complete(suggestion, issue) {
      await run(
        sql`UPDATE card_suggestions SET issue_number = ${issue.number}, issue_url = ${issue.url}, updated_at = now()
          WHERE id = ${suggestion}`,
      )
    },
    async remove(suggestion) {
      await run(sql`DELETE FROM card_suggestions WHERE id = ${suggestion}`)
    },
    async report(suggestion, tokenHash, note, at): Promise<ReportResult> {
      const now = stamp(at)
      const reported = (
        await run(
          sql`UPDATE card_suggestions SET reported_at = ${now}, report_note = ${note}, updated_at = ${now}
            WHERE id = ${suggestion} AND report_token_hash = ${tokenHash} AND reported_at IS NULL
            RETURNING deck_id`,
        )
      ).rows[0]
      if (reported) return { outcome: 'reported', deck: id(reported['deck_id']) ?? 0 }
      const known = await run(
        sql`SELECT 1 FROM card_suggestions WHERE id = ${suggestion} AND report_token_hash = ${tokenHash}`,
      )
      return known.rows.length > 0 ? { outcome: 'already' } : { outcome: 'unknown' }
    },
    async settle(suggestion, outcome, at) {
      const now = stamp(at)
      const result = await run(
        sql`UPDATE card_suggestions SET settled_at = ${now}, outcome = ${outcome}, updated_at = ${now}
          WHERE id = ${suggestion} AND reported_at IS NOT NULL AND settled_at IS NULL RETURNING id`,
      )
      return result.rows.length > 0
    },
    async block(customer, reason, at) {
      const now = stamp(at)
      const inserted = await run(
        sql`INSERT INTO suggestion_blocks (customer_id, reason, at, created_at, updated_at)
          VALUES (${customer}, ${reason}, ${now}, ${now}, ${now})
          ON CONFLICT (customer_id) DO NOTHING RETURNING id`,
      )
      await run(
        sql`UPDATE card_suggestions SET settled_at = ${now}, outcome = 'blocked', updated_at = ${now}
          WHERE customer_id = ${customer} AND reported_at IS NOT NULL AND settled_at IS NULL`,
      )
      return inserted.rows.length > 0
    },
    async purge({ customersBefore, rowsBefore }) {
      const customers = await run(
        sql`UPDATE card_suggestions SET customer_id = NULL
          WHERE customer_id IS NOT NULL AND created_at < ${stamp(customersBefore)} RETURNING id`,
      )
      const rows = await run(
        sql`DELETE FROM card_suggestions WHERE created_at < ${stamp(rowsBefore)} RETURNING id`,
      )
      return { customers: customers.rows.length, rows: rows.rows.length }
    },
  }
}

/**
 * An account deletion: its suggestions lose the account (the foreign key would too) and its block
 * rows go. In the request's transaction.
 */
export async function forgetCardSuggestionsOf(
  payload: Payload,
  customer: number,
  req?: Partial<PayloadRequest>,
): Promise<void> {
  const database = await transactionDb(payload, req)
  await database.execute(
    sql`UPDATE card_suggestions SET customer_id = NULL WHERE customer_id = ${customer}`,
  )
  await database.execute(sql`DELETE FROM suggestion_blocks WHERE customer_id = ${customer}`)
}
