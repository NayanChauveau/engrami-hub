import { readFile } from 'node:fs/promises'
import { sql } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'
import { noteIndexOf, notetypesOf } from '../../domain/note-index'
import { blobPath } from '../files/blob-store'
import { payloadNoteSearchStore } from './note-search-store'

export interface NoteSearchBackfillDeps {
  dataDir: string
  /** Publish slots (application/publish.ts): a large deck.json takes both, as at publish. */
  slot: (weight: number) => Promise<(() => void) | null>
  /** The size from which a deck.json takes the whole publish capacity (`EXCLUSIVE_DECK_JSON_BYTES`). */
  exclusiveBytes: number
  log?: (message: string, data: Record<string, unknown>) => void
}

/**
 * Fills the note index of the editions that have none (those published before the table existed):
 * one edition at a time, so two deck.json are never in memory together, each read from its stored
 * blob. Resumable and idempotent. An edition whose latest version changed meanwhile is left to the
 * publish that changed it: the index is replaced only under the edition's lock, and only if the
 * version read is still the latest.
 */
export async function backfillNoteSearch(
  payload: Payload,
  deps: NoteSearchBackfillDeps,
): Promise<{ editions: number; notes: number; skipped: number }> {
  const store = payloadNoteSearchStore(payload)
  const done = { editions: 0, notes: 0, skipped: 0 }
  for (let after = 0; ;) {
    const next = await payload.db.drizzle.execute<{
      edition: unknown
      version: unknown
      sha256: unknown
      bytes: unknown
    }>(sql`
    SELECT e."id" AS "edition", v."id" AS "version", v."deck_json_sha256" AS "sha256",
      v."files" -> 'deck.json' ->> 'size' AS "bytes"
    FROM "editions" e JOIN "versions" v ON v."id" = e."latest_version_id"
    WHERE e."id" > ${after}
      AND NOT EXISTS (SELECT 1 FROM "decks_note_search" n WHERE n."edition" = e."id")
    ORDER BY e."id" LIMIT 1`)
    const row = next.rows[0]
    if (!row) return done
    const edition = Number(row.edition)
    const version = Number(row.version)
    after = edition
    const release = await deps.slot(Number(row.bytes) > deps.exclusiveBytes ? 2 : 1)
    // Busy: the job fails and its retry carries on with the editions left.
    if (!release) throw new Error('decks-note-search-backfill: publish slots busy')
    try {
      let notes
      let notetypes
      try {
        const deck = JSON.parse(
          await readFile(blobPath(deps.dataDir, String(row.sha256)), 'utf8'),
        ) as unknown
        notes = noteIndexOf(deck)
        notetypes = notetypesOf(deck, notes)
      } catch (error) {
        // A blob that is gone or unreadable: the edition stays without notes, the others go on.
        deps.log?.('note search backfill: deck.json unreadable', { edition, error: String(error) })
        done.skipped++
        continue
      }
      await payload.db.drizzle.transaction(async (tx) => {
        const locked = await tx.execute<{ latest: unknown }>(
          sql`SELECT "latest_version_id" AS "latest" FROM "editions" WHERE "id" = ${edition} FOR UPDATE`,
        )
        if (Number(locked.rows[0]?.latest) !== version) return
        await store.replace(edition, notes, notetypes, tx)
        done.editions++
        done.notes += notes.length
      })
    } finally {
      release()
    }
  }
}
