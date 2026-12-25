import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import type { FollowedEdition, FollowRow, FollowsStore } from '../../application/follows'
import { isDeckStatus } from '../../domain/status'
import { transactionDb } from './transaction-db'

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const nullableText = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null
const id = (value: unknown): number | null => {
  const number = Number(value)
  return value !== null && Number.isSafeInteger(number) ? number : null
}
/** A timestamp as node-postgres gives it (Date or ISO text). */
const date = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'string' ? value : 0)

const editionOf = (row: Record<string, unknown>): FollowedEdition => {
  const status = row['deck_status']
  return {
    editionId: id(row['edition_id']) ?? 0,
    deck: id(row['deck']) ?? 0,
    handle: text(row['handle']),
    deckId: text(row['deck_id']),
    edition: text(row['code']),
    // An unknown status is never shown: treated as hidden.
    deckStatus: isDeckStatus(status) ? status : 'hidden',
    ownerId: id(row['owner_id']),
    name: nullableText(row['name']),
    icon: nullableText(row['icon']),
    published: row['published'] === true,
  }
}

// The edition, its deck and author, and its latest version's summary.
const EDITION = sql`
  SELECT e.id AS edition_id, d.id AS deck, a.handle, d.deck_id, e.code, d.status AS deck_status,
    a.customer_id AS owner_id, v.summary->>'name' AS name, v.summary->>'icon' AS icon,
    (v.id IS NOT NULL) AS published
  FROM editions e
  JOIN decks d ON d.id = e.deck_id
  JOIN authors a ON a.id = d.author_id
  LEFT JOIN versions v ON v.id = e.latest_version_id`

/**
 * Follows on Postgres through Payload's drizzle: `INSERT … ON CONFLICT DO NOTHING` on the
 * (customer, edition) unique index keeps one follow under concurrent requests. With `req`, joins
 * that request's transaction (the account deletion).
 */
export function payloadFollowsStore(payload: Payload, req?: Partial<PayloadRequest>): FollowsStore {
  const database = () => transactionDb(payload, req)
  return {
    async edition(handle, deckId, edition) {
      const result = await (
        await database()
      ).execute(
        sql`${EDITION} WHERE a.handle = ${handle} AND d.deck_id = ${deckId} AND e.code = ${edition} LIMIT 1`,
      )
      const row = result.rows[0]
      return row ? editionOf(row) : null
    },
    async add(customerId, editionId, at) {
      const db = await database()
      const stamp = at.toISOString()
      await db.execute(
        sql`INSERT INTO follows (customer_id, edition_id, created_at, updated_at) VALUES (${customerId}, ${editionId}, ${stamp}, ${stamp}) ON CONFLICT (customer_id, edition_id) DO NOTHING`,
      )
      const result = await db.execute<{ created_at: unknown }>(
        sql`SELECT created_at FROM follows WHERE customer_id = ${customerId} AND edition_id = ${editionId}`,
      )
      return date(result.rows[0]?.created_at ?? stamp)
    },
    async remove(customerId, editionId) {
      await (
        await database()
      ).execute(
        sql`DELETE FROM follows WHERE customer_id = ${customerId} AND edition_id = ${editionId}`,
      )
    },
    async has(customerId, editionId) {
      const result = await (
        await database()
      ).execute(
        sql`SELECT 1 FROM follows WHERE customer_id = ${customerId} AND edition_id = ${editionId}`,
      )
      return result.rows.length > 0
    },
    async list(customerId) {
      const result = await (
        await database()
      ).execute(
        sql`SELECT x.*, f.created_at AS followed_at FROM follows f JOIN (${EDITION}) x ON x.edition_id = f.edition_id WHERE f.customer_id = ${customerId}`,
      )
      return result.rows.map((row): FollowRow => ({
        ...editionOf(row),
        followedAt: date(row['followed_at']),
      }))
    },
    async removeAll(customerId) {
      const result = await (
        await database()
      ).execute(
        sql`WITH gone AS (DELETE FROM follows WHERE customer_id = ${customerId} RETURNING edition_id)
          SELECT DISTINCT e.deck_id AS deck FROM gone JOIN editions e ON e.id = gone.edition_id`,
      )
      return result.rows.flatMap((row) => {
        const deck = id(row['deck'])
        return deck === null ? [] : [deck]
      })
    },
  }
}
