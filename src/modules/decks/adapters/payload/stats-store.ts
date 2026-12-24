import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import type { CountRow, StatsStore } from '../../application/stats'
import { DECK_STAT_METRICS, type DeckStatMetric, type FetchMetric } from '../../domain/stats'
import { transactionDb } from './transaction-db'

const number = (value: unknown): number => Number(value)
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const metricOf = (value: unknown): DeckStatMetric =>
  DECK_STAT_METRICS.find((metric) => metric === value) ?? 'unknown'

/** A day as `YYYY-MM-DD` (UTC) from the stored timestamp. */
const DAY = sql.raw(`to_char(s.day AT TIME ZONE 'UTC', 'YYYY-MM-DD')`)
const dayStart = (day: string) => `${day}T00:00:00Z`

/**
 * The followers of each deck: distinct accounts over all its editions. The catalogue store joins
 * it as well (one number, read live, never from `deck-stats`).
 */
export const FOLLOWERS_BY_DECK = sql`
  SELECT e.deck_id AS deck, count(DISTINCT f.customer_id) AS followers
  FROM follows f
  JOIN editions e ON e.id = f.edition_id
  GROUP BY e.deck_id`

/** Rows in a stable order (deck, edition, day, metric), keys merged: no two statements wait on each other. */
function ordered(rows: readonly CountRow[]): CountRow[] {
  const merged = new Map<string, CountRow>()
  for (const row of rows) {
    const key = JSON.stringify([row.deck, row.edition, row.day, row.metric])
    const known = merged.get(key)
    merged.set(key, known ? { ...known, count: known.count + row.count } : { ...row })
  }
  const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  return [...merged.values()].sort(
    (a, b) =>
      a.deck - b.deck ||
      byText(a.edition, b.edition) ||
      byText(a.day, b.day) ||
      byText(a.metric, b.metric),
  )
}

/**
 * Statistics on Postgres through Payload's drizzle. The unique (deck, edition, day, metric) index
 * makes the flush one `INSERT … ON CONFLICT DO UPDATE` that adds up, whichever container runs it.
 * With `req`, joins that request's transaction.
 */
export function payloadStatsStore(payload: Payload, req?: Partial<PayloadRequest>): StatsStore {
  const database = () => transactionDb(payload, req)
  const rowsOf = async (query: ReturnType<typeof sql>) =>
    (await (await database()).execute(query)).rows
  return {
    async add(rows) {
      if (rows.length === 0) return
      const values = sql.join(
        ordered(rows).map(
          (row) => sql`(${row.deck}, ${row.edition}, ${row.day}, ${row.metric}, ${row.count})`,
        ),
        sql`, `,
      )
      await rowsOf(sql`
        INSERT INTO deck_stats (deck_id, edition_id, day, metric, count, created_at, updated_at)
        SELECT e.deck_id, e.id, (v.day || 'T00:00:00Z')::timestamptz,
          v.metric::enum_deck_stats_metric, v.count::integer, now(), now()
        FROM (VALUES ${values}) AS v(deck, code, day, metric, count)
        JOIN editions e ON e.deck_id = v.deck::integer AND e.code = v.code
        ORDER BY e.deck_id, e.id, v.day, v.metric
        ON CONFLICT (deck_id, edition_id, day, metric) DO UPDATE
        SET count = deck_stats.count + excluded.count, updated_at = excluded.updated_at`)
    },
    async snapshotFollows(day) {
      await rowsOf(sql`
        INSERT INTO deck_stats (deck_id, edition_id, day, metric, count, created_at, updated_at)
        SELECT e.deck_id, e.id, ${dayStart(day)}::timestamptz, 'follows'::enum_deck_stats_metric,
          (SELECT count(*) FROM follows f WHERE f.edition_id = e.id), now(), now()
        FROM editions e
        ORDER BY e.deck_id, e.id
        ON CONFLICT (deck_id, edition_id, day, metric) DO UPDATE
        SET count = excluded.count, updated_at = excluded.updated_at`)
    },
    async daily(deck, from) {
      return (
        await rowsOf(sql`
          SELECT e.code, ${DAY} AS day, s.metric, s.count
          FROM deck_stats s
          JOIN editions e ON e.id = s.edition_id
          WHERE s.deck_id = ${deck} AND s.day >= ${dayStart(from)}::timestamptz
          ORDER BY s.day, e.code, s.metric`)
      ).map((row) => ({
        edition: text(row['code']),
        day: text(row['day']),
        metric: metricOf(row['metric']),
        count: number(row['count']),
      }))
    },
    async totals(deck) {
      return (
        await rowsOf(sql`
          SELECT e.code, s.metric, sum(s.count) AS count,
            to_char(min(s.day) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS first
          FROM deck_stats s
          JOIN editions e ON e.id = s.edition_id
          WHERE s.deck_id = ${deck} AND s.metric <> 'follows'
          GROUP BY e.code, s.metric
          ORDER BY e.code, s.metric`)
      ).map((row) => ({
        edition: text(row['code']),
        // Never 'follows': filtered above.
        metric: metricOf(row['metric']) as FetchMetric,
        count: number(row['count']),
        first: text(row['first']),
      }))
    },
    async editionFollows(deck) {
      return (
        await rowsOf(sql`
          SELECT e.code, count(f.id) AS count
          FROM editions e
          LEFT JOIN follows f ON f.edition_id = e.id
          WHERE e.deck_id = ${deck} AND e.latest_version_id IS NOT NULL
          GROUP BY e.id, e.code
          ORDER BY e.code`)
      ).map((row) => ({ edition: text(row['code']), count: number(row['count']) }))
    },
    async followers(deck) {
      const row = (
        await rowsOf(sql`
          SELECT count(DISTINCT f.customer_id) AS followers
          FROM follows f
          JOIN editions e ON e.id = f.edition_id
          WHERE e.deck_id = ${deck}`)
      )[0]
      return number(row?.['followers'] ?? 0)
    },
  }
}
