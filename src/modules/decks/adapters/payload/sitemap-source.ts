import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import { entriesPerPage, type SitemapPlan, type SitemapSource } from '../../application/sitemap'
import { transactionDb } from './transaction-db'

type Row = Record<string, unknown>
type Db = Awaited<ReturnType<typeof transactionDb>>

/** The `catalogue_meta` key holding the sitemap's plan. */
const PLAN_KEY = 'sitemap'

const rowsOf = async (db: Db, query: ReturnType<typeof sql>): Promise<Row[]> =>
  ((await db.execute(query)) as { rows: Row[] }).rows

/**
 * Stores where the sitemap's pages start (`catalogue_meta`), computed in one pass over each
 * table's key index: how many decks and tags, and the key that closes every full page. Run by the
 * catalogue's refresh and rebuild, so no request counts or skips rows. Decks go by `deck`, tags by
 * `tag` in the primary key's own order (no COLLATE: the index serves the range read).
 */
export async function storeSitemapPlan(db: Db, perPage: number = entriesPerPage()): Promise<void> {
  const deckRows = await rowsOf(
    db,
    sql`SELECT deck AS key FROM (SELECT deck, row_number() OVER (ORDER BY deck) AS rn
      FROM catalogue_entries) d WHERE rn % ${perPage} = 0 ORDER BY rn`,
  )
  const [counts] = await rowsOf(
    db,
    sql`SELECT (SELECT count(*) FROM catalogue_entries) AS decks,
      (SELECT count(*) FROM tag_counts WHERE decks >= 1) AS tags`,
  )
  const decks = Number(counts?.['decks'] ?? 0)
  const tags = Number(counts?.['tags'] ?? 0)
  const deckEnds = deckRows.map((row) => Number(row['key']))
  // Tags continue the numbering after the decks: the page closes where (decks + rn) is a multiple.
  const tagEnds = (
    await rowsOf(
      db,
      sql`SELECT tag FROM (SELECT tag, row_number() OVER (ORDER BY tag) AS rn
        FROM tag_counts WHERE decks >= 1) t WHERE (rn + ${decks}) % ${perPage} = 0 ORDER BY rn`,
    )
  ).map((row) => String(row['tag']))
  const plan: SitemapPlan = { perPage, decks, tags, ends: [...deckEnds, ...tagEnds] }
  await db.execute(sql`
    INSERT INTO catalogue_meta (key, value) VALUES (${PLAN_KEY}, ${JSON.stringify(plan)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`)
}

function planOf(value: unknown): SitemapPlan | null {
  if (typeof value !== 'object' || value === null) return null
  const { perPage, decks, tags, ends } = value as Record<string, unknown>
  if (typeof perPage !== 'number' || perPage < 1) return null
  if (typeof decks !== 'number' || typeof tags !== 'number' || !Array.isArray(ends)) return null
  return { perPage, decks, tags, ends: ends as (number | string)[] }
}

/**
 * The sitemap's reads on the catalogue's read model: `catalogue_entries` has a row for each
 * approved, visible deck and no other (hidden or pending decks are never in it), `tag_counts` the
 * tags with their deck count. A page is one range read after a key of the stored plan.
 */
export function payloadSitemapSource(
  payload: Payload,
  req?: Partial<PayloadRequest>,
): SitemapSource {
  const rows = async (query: ReturnType<typeof sql>) =>
    rowsOf(await transactionDb(payload, req), query)
  return {
    async plan() {
      const [row] = await rows(sql`SELECT value FROM catalogue_meta WHERE key = ${PLAN_KEY}`)
      return planOf(row?.['value'])
    },
    async decksAfter(after, limit, upTo) {
      const found = await rows(sql`SELECT deck, handle, deck_id, updated_at FROM catalogue_entries
        WHERE ${after === null ? sql`TRUE` : sql`deck > ${after}`}
          AND ${upTo === undefined ? sql`TRUE` : sql`deck <= ${upTo}`} ORDER BY deck LIMIT ${limit}`)
      return found.map((row) => ({
        key: Number(row['deck']),
        handle: String(row['handle']),
        deckId: String(row['deck_id']),
        updatedAt: new Date(row['updated_at'] as string | Date),
      }))
    },
    async tagsAfter(after, limit, upTo) {
      const found = await rows(sql`SELECT tag FROM tag_counts WHERE decks >= 1
        AND ${after === null ? sql`TRUE` : sql`tag > ${after}`}
        AND ${upTo === undefined ? sql`TRUE` : sql`tag <= ${upTo}`} ORDER BY tag LIMIT ${limit}`)
      return found.map((row) => String(row['tag']))
    },
  }
}
