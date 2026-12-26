import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import type { SitemapSource } from '../../application/sitemap'
import { transactionDb } from './transaction-db'

type Row = Record<string, unknown>

/**
 * The sitemap's reads on the catalogue's read model: `catalogue_entries` has a row for each
 * approved, visible deck and no other (hidden or pending decks are never in it), `tag_counts` the
 * tags with their deck count. Keyset on the primary keys; no offset on rows, only on the index.
 */
export function payloadSitemapSource(
  payload: Payload,
  req?: Partial<PayloadRequest>,
): SitemapSource {
  const rows = async (query: ReturnType<typeof sql>): Promise<Row[]> =>
    ((await (await transactionDb(payload, req)).execute(query)) as { rows: Row[] }).rows
  const number = (value: unknown) => Number(value ?? 0)
  return {
    async counts() {
      const [row] = await rows(sql`SELECT
        (SELECT count(*) FROM catalogue_entries) AS decks,
        (SELECT count(*) FROM tag_counts WHERE decks >= 1) AS tags`)
      return { decks: number(row?.['decks']), tags: number(row?.['tags']) }
    },
    async decksAfter(after, limit) {
      const found = await rows(sql`SELECT deck, handle, deck_id, updated_at FROM catalogue_entries
        WHERE ${after === null ? sql`TRUE` : sql`deck > ${after}`} ORDER BY deck LIMIT ${limit}`)
      return found.map((row) => ({
        key: number(row['deck']),
        handle: String(row['handle']),
        deckId: String(row['deck_id']),
        updatedAt: new Date(row['updated_at'] as string | Date),
      }))
    },
    async tagsAfter(after, limit) {
      const found = await rows(sql`SELECT tag FROM tag_counts WHERE decks >= 1
        AND ${after === null ? sql`TRUE` : sql`tag > ${after} COLLATE "C"`}
        ORDER BY tag COLLATE "C" LIMIT ${limit}`)
      return found.map((row) => String(row['tag']))
    },
    async deckKeyAt(position) {
      const [row] = await rows(
        sql`SELECT deck FROM catalogue_entries ORDER BY deck OFFSET ${position} LIMIT 1`,
      )
      return row ? number(row['deck']) : null
    },
    async tagKeyAt(position) {
      const [row] = await rows(sql`SELECT tag FROM tag_counts WHERE decks >= 1
        ORDER BY tag COLLATE "C" OFFSET ${position} LIMIT 1`)
      return row ? String(row['tag']) : null
    },
  }
}
