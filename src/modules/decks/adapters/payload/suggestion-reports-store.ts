import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import { transactionDb } from './transaction-db'

const id = (value: unknown): number | null => {
  const number = Number(value)
  return value !== null && value !== undefined && Number.isSafeInteger(number) ? number : null
}
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const date = (value: unknown): Date => (value instanceof Date ? value : new Date(String(value)))

/** What the report page shows once the token checks. */
export interface SuggestionReportFacts {
  deckName: string
  field: string
  issueUrl: string | null
}

/** A reported, unsettled suggestion, for the administration and the editor's e-mail. */
export interface ReportedSuggestion extends SuggestionReportFacts {
  id: number
  deck: number
  /** The deck's public address, null when it has no author any more. */
  path: { handle: string; deckId: string } | null
  createdAt: Date
  reportedAt: Date
  note: string
  /** Null once the account link is erased (90 days). */
  customer: number | null
  /** How many suggestions the account has sent (those still stored); 0 without an account. */
  count: number
}

/**
 * The read side of the abuse reports (« Suggestions signalées »): the facts the report page shows,
 * the open queue, one report for the e-mail. Reads only; the use cases (`report`, `dismiss`,
 * `block`) write. With `req`, joins that request's transaction.
 */
export function payloadSuggestionReportsStore(payload: Payload, req?: Partial<PayloadRequest>) {
  const run = async (query: ReturnType<typeof sql>) =>
    (await transactionDb(payload, req)).execute(query)

  // One suggestion with its deck's name (the edition's latest version, as the deck page shows it),
  // its public address and the account's count. `where` selects the rows.
  const select = (where: ReturnType<typeof sql>) =>
    run(
      sql`SELECT cs.id, cs.deck_id AS deck, cs.field, cs.issue_url, cs.created_at, cs.reported_at,
          cs.report_note, cs.customer_id AS customer, a.handle, d.deck_id AS deck_slug,
          v.summary->>'name' AS name,
          CASE WHEN cs.customer_id IS NULL THEN 0 ELSE
            (SELECT count(*) FROM card_suggestions c2 WHERE c2.customer_id = cs.customer_id) END AS count
        FROM card_suggestions cs
        JOIN decks d ON d.id = cs.deck_id
        LEFT JOIN authors a ON a.id = d.author_id
        LEFT JOIN editions e ON e.deck_id = cs.deck_id AND e.code = cs.edition
        LEFT JOIN versions v ON v.id = e.latest_version_id
        WHERE ${where}
        ORDER BY cs.reported_at ASC NULLS LAST, cs.id ASC`,
    )

  const reported = (row: Record<string, unknown>): ReportedSuggestion | null => {
    const suggestion = id(row['id'])
    const deck = id(row['deck'])
    if (suggestion === null || deck === null) return null
    const handle = textOrNull(row['handle'])
    const deckId = text(row['deck_slug'])
    return {
      id: suggestion,
      deck,
      path: handle ? { handle, deckId } : null,
      deckName: text(row['name']) || deckId,
      field: text(row['field']),
      issueUrl: textOrNull(row['issue_url']),
      createdAt: date(row['created_at']),
      reportedAt: date(row['reported_at']),
      note: text(row['report_note']),
      customer: id(row['customer']),
      count: id(row['count']) ?? 0,
    }
  }

  return {
    /** The facts of the suggestion whose report token has this hash; null for any other case. */
    async view(suggestion: number, tokenHash: string): Promise<SuggestionReportFacts | null> {
      const row = (await select(sql`cs.id = ${suggestion} AND cs.report_token_hash = ${tokenHash}`))
        .rows[0]
      const found = row && reported(row)
      return found
        ? { deckName: found.deckName, field: found.field, issueUrl: found.issueUrl }
        : null
    },

    /** The open reports (reported, not settled), oldest first. */
    async open(): Promise<ReportedSuggestion[]> {
      const rows = (await select(sql`cs.reported_at IS NOT NULL AND cs.settled_at IS NULL`)).rows
      return rows.flatMap((row) => reported(row) ?? [])
    },

    /** One report still open, or null. */
    async openOne(suggestion: number): Promise<ReportedSuggestion | null> {
      const row = (
        await select(
          sql`cs.id = ${suggestion} AND cs.reported_at IS NOT NULL AND cs.settled_at IS NULL`,
        )
      ).rows[0]
      return row ? reported(row) : null
    },

    /** A reported suggestion, settled or not (the e-mail of a report just made). */
    async one(suggestion: number): Promise<ReportedSuggestion | null> {
      const row = (await select(sql`cs.id = ${suggestion} AND cs.reported_at IS NOT NULL`)).rows[0]
      return row ? reported(row) : null
    },
  }
}
