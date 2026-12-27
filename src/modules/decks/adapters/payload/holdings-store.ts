import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import type { GcStore } from '../../application/media-gc'
import type { HoldingsStore } from '../../application/ports'
import type { MediaRef } from '../../domain/media'
import { backfillHoldingsSql } from '../../../../migrations/20261229_000000_media_holdings'
import { transactionDb } from './transaction-db'

/** Rows per statement: a batch of 1 000 holdings is 3 000 parameters, far below Postgres's limit. */
const BATCH = 1000

function batches<T>(items: readonly T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += BATCH) out.push(items.slice(i, i + BATCH))
  return out
}

const rowsIn = async (
  payload: Payload,
  req: Partial<PayloadRequest> | undefined,
  query: ReturnType<typeof sql>,
) => (await (await transactionDb(payload, req)).execute(query)).rows

/** The distinct files of `files`, by sha256, in sha256 order (rows are locked in that order). */
function distinctRefs(files: readonly MediaRef[]): MediaRef[] {
  const distinct = new Map<string, MediaRef>()
  for (const file of files) distinct.set(file.sha256, file)
  return [...distinct.values()].sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1))
}

/**
 * The holdings work of recording a version, in `req`'s transaction. The author's existing rows
 * among `linked` and `received` are locked and marked referenced, then the other `received` are
 * inserted as referenced holdings (a row inserted meanwhile is marked referenced, its size kept).
 * `false` when one of `linked` is no longer the author's holding: the caller rolls back. Every row
 * is locked or inserted in sha256 order, so two records of one author wait for each other instead
 * of deadlocking, and the media collection cannot delete a locked holding before the commit.
 */
export async function referenceHoldings(
  payload: Payload,
  req: Partial<PayloadRequest>,
  author: number,
  move: { received: readonly MediaRef[]; linked: readonly string[] },
): Promise<boolean> {
  const received = distinctRefs(move.received)
  const wanted = [...new Set([...move.linked, ...received.map((file) => file.sha256)])].sort()
  const existing = new Set<string>()
  for (const batch of batches(wanted)) {
    const list = sql.join(
      batch.map((one) => sql`${one}`),
      sql`, `,
    )
    const rows = await rowsIn(
      payload,
      req,
      sql`
        UPDATE media_holdings h SET referenced = true, last_seen_at = now(), updated_at = now()
        FROM (
          SELECT id FROM media_holdings
          WHERE author_id = ${author} AND sha256 IN (${list})
          ORDER BY sha256
          FOR UPDATE
        ) AS locked
        WHERE h.id = locked.id
        RETURNING h.sha256`,
    )
    for (const row of rows) existing.add(String(row['sha256']))
  }
  if (move.linked.some((sha256) => !existing.has(sha256))) return false
  for (const batch of batches(received.filter((file) => !existing.has(file.sha256)))) {
    const values = sql.join(
      batch.map((file) => sql`(${file.sha256}, ${file.size})`),
      sql`, `,
    )
    await rowsIn(
      payload,
      req,
      sql`
        INSERT INTO media_holdings (author_id, sha256, size, referenced, last_seen_at, created_at, updated_at)
        SELECT ${author}::integer, v.sha256, v.size::numeric, true, now(), now(), now()
        FROM (VALUES ${values}) AS v(sha256, size)
        ORDER BY v.sha256
        ON CONFLICT (author_id, sha256)
        DO UPDATE SET referenced = true, last_seen_at = now(), updated_at = now()`,
    )
  }
  return true
}

/** Bytes of the distinct sha256s of `files` the author holds no holding for. */
export async function unheldBytesOf(
  payload: Payload,
  author: number,
  files: readonly MediaRef[],
): Promise<number> {
  let bytes = 0
  for (const batch of batches(distinctRefs(files))) {
    const values = sql.join(
      batch.map((file) => sql`(${file.sha256}, ${file.size})`),
      sql`, `,
    )
    const rows = await rowsIn(
      payload,
      undefined,
      sql`
        SELECT coalesce(sum(v.size::numeric), 0) AS bytes
        FROM (VALUES ${values}) AS v(sha256, size)
        WHERE NOT EXISTS (
          SELECT 1 FROM media_holdings h WHERE h.author_id = ${author} AND h.sha256 = v.sha256
        )`,
    )
    bytes += Number(rows[0]?.['bytes'] ?? 0)
  }
  return bytes
}

/**
 * The media holdings on Postgres through Payload's drizzle, in SQL (28 000 `payload.create` calls
 * would be too slow). The unique (author, sha256) index makes the inserts idempotent under
 * concurrency. With `req`, joins that request's transaction.
 */
export function payloadHoldingsStore(
  payload: Payload,
  req?: Partial<PayloadRequest>,
): HoldingsStore {
  const rowsOf = async (query: ReturnType<typeof sql>) =>
    (await (await transactionDb(payload, req)).execute(query)).rows
  return {
    async held(author, sha256s) {
      const found = new Set<string>()
      // Rows are locked in sha256 order, as `referenceHoldings` locks them: a refresh and the
      // record of a version of the same author wait for each other instead of deadlocking.
      for (const batch of batches([...new Set(sha256s)].sort())) {
        const list = sql.join(
          batch.map((one) => sql`${one}`),
          sql`, `,
        )
        const rows = await rowsOf(sql`
          UPDATE media_holdings h SET last_seen_at = now(), updated_at = now()
          FROM (
            SELECT id FROM media_holdings
            WHERE author_id = ${author} AND sha256 IN (${list})
            ORDER BY sha256
            FOR UPDATE
          ) AS locked
          WHERE h.id = locked.id
          RETURNING h.sha256`)
        for (const row of rows) found.add(String(row['sha256']))
      }
      return found
    },
    async heldBytes(author) {
      const rows = await rowsOf(
        sql`SELECT coalesce(sum(size), 0) AS bytes FROM media_holdings WHERE author_id = ${author}`,
      )
      return Number(rows[0]?.['bytes'] ?? 0)
    },
    async addUnreferenced(author, files) {
      const distinct = new Map<string, MediaRef>()
      for (const file of files) distinct.set(file.sha256, file)
      let added = 0
      for (const batch of batches([...distinct.values()])) {
        const values = sql.join(
          batch.map((file) => sql`(${author}, ${file.sha256}, ${file.size})`),
          sql`, `,
        )
        const rows = await rowsOf(sql`
          INSERT INTO media_holdings (author_id, sha256, size, referenced, last_seen_at, created_at, updated_at)
          SELECT v.author::integer, v.sha256, v.size::numeric, false, now(), now(), now()
          FROM (VALUES ${values}) AS v(author, sha256, size)
          ORDER BY v.sha256
          ON CONFLICT (author_id, sha256) DO NOTHING
          RETURNING id`)
        added += rows.length
      }
      return added
    },
    async forget(author, sha256s) {
      // Locked in sha256 order before the delete, as everywhere else: no deadlock with a record.
      for (const batch of batches([...new Set(sha256s)].sort())) {
        const list = sql.join(
          batch.map((one) => sql`${one}`),
          sql`, `,
        )
        await rowsOf(sql`
          DELETE FROM media_holdings h
          USING (
            SELECT id FROM media_holdings
            WHERE author_id = ${author} AND sha256 IN (${list})
            ORDER BY sha256
            FOR UPDATE
          ) AS locked
          WHERE h.id = locked.id`)
      }
    },
  }
}

/**
 * The media collection's queries, outside any transaction: the collection runs under the exclusive
 * blob lock, so no upload or record writes a holding or a version between them.
 */
export function payloadGcStore(payload: Payload): GcStore {
  const rowsOf = (query: ReturnType<typeof sql>) => rowsIn(payload, undefined, query)
  return {
    async backfill() {
      // The migration's own statement, idempotent: the versions an old container recorded during
      // a deploy, after the migration ran but without holdings, get theirs.
      return (await rowsOf(sql`${backfillHoldingsSql} RETURNING id`)).length
    },
    async deleteStale(before) {
      const rows = await rowsOf(sql`
        DELETE FROM media_holdings
        WHERE referenced = false AND last_seen_at < ${before.toISOString()}::timestamptz
        RETURNING sha256`)
      return rows.map((row) => String(row['sha256']))
    },
    async unused(sha256s) {
      const unused: string[] = []
      for (const batch of batches([...new Set(sha256s)])) {
        const values = sql.join(
          batch.map((one) => sql`(${one})`),
          sql`, `,
        )
        // First the holdings (an indexed lookup), and only the sha256s nobody holds are looked
        // for in the versions' files maps: that scan reads every version, so it is skipped when
        // every file is held, as nearly all are.
        // No filter on the maps' type: a map that is not an object makes jsonb_each raise, the
        // run fails, and nothing is unlinked (fail closed).
        const unheld = (
          await rowsOf(sql`
            SELECT v.sha256 FROM (VALUES ${values}) AS v(sha256)
            WHERE NOT EXISTS (SELECT 1 FROM media_holdings h WHERE h.sha256 = v.sha256)`)
        ).map((row) => String(row['sha256']))
        if (!unheld.length) continue
        const list = sql.join(
          unheld.map((one) => sql`${one}`),
          sql`, `,
        )
        const named = new Set(
          (
            await rowsOf(sql`
              SELECT DISTINCT f.value->>'sha256' AS sha256
              FROM versions ver
              CROSS JOIN LATERAL jsonb_each(ver.files) AS f(name, value)
              WHERE f.value->>'sha256' IN (${list})`)
          ).map((row) => String(row['sha256'])),
        )
        const gone = new Set(unheld.filter((sha256) => !named.has(sha256)))
        // In the order asked.
        unused.push(...batch.filter((sha256) => gone.has(sha256)))
      }
      return unused
    },
  }
}
