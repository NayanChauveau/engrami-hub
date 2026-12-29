import { sql } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'
import type { NoteSearchStore, StoredNote } from '../../application/note-search'
import type { RecordId } from '../../domain/model'
import { cleanIndexText as clean, type IndexedNote } from '../../domain/note-index'
import { toNotetype, type Notetype } from '../../domain/preview'
import { foldSearch, MAX_QUERY_LENGTH } from '../../domain/search'

/** Rows written per statement. */
const BATCH = 500
/** Words of a query that count; the rest is ignored. */
const MAX_WORDS = 10

type Db = Payload['db']['drizzle']

/**
 * JSON text for a jsonb column: NUL, which jsonb refuses, is dropped, and a lone surrogate (which
 * JSON.stringify writes as an escape that jsonb refuses) becomes U+FFFD.
 */
export const json = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    typeof item === 'string' ? item.replace(/\u0000/g, '').toWellFormed() : item,
  )

/** A PostgreSQL text array literal, sent as one parameter. */
const pgArray = (values: readonly string[]): string =>
  `{${values.map((value) => `"${value.replace(/[\\"]/g, '\\$&')}"`).join(',')}}`

type Row = Record<string, unknown> & {
  guid: string
  notetype: string
  fields: unknown
}

/** A row of the index as a note: its `[name, HTML]` pairs, the malformed ones left out. */
function stored(row: Row): StoredNote {
  const pairs = Array.isArray(row.fields) ? (row.fields as unknown[]) : []
  return {
    guid: row.guid,
    notetype: row.notetype,
    fields: pairs.flatMap((pair): [string, string][] =>
      Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string'
        ? [[pair[0], pair[1]]]
        : [],
    ),
  }
}

/** The words of a query, folded as the index is, as `LIKE` patterns (no wildcard of the visitor's). */
export function queryPatterns(query: string): string[] {
  const words = clean(foldSearch(query.slice(0, MAX_QUERY_LENGTH)))
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_WORDS)
  return words.map((word) => `%${word.replace(/[\\%_]/g, '\\$&')}%`)
}

/**
 * The notes index on PostgreSQL (`decks_note_search`, migration 20261231_000000): plain SQL outside
 * Payload's schema, like the catalogue's read model. The search is a trigram-indexed `LIKE` per
 * word, all of them required, on the folded text.
 */
export function payloadNoteSearchStore(payload: Payload): NoteSearchStore {
  return {
    async replace(
      edition: RecordId,
      notes: readonly IndexedNote[],
      notetypes: readonly Notetype[],
      db?: unknown,
    ) {
      const run = (db as Db | undefined) ?? payload.db.drizzle
      await run.execute(sql`DELETE FROM "decks_note_search" WHERE "edition" = ${edition}`)
      await run.execute(sql`DELETE FROM "decks_note_search_notetypes" WHERE "edition" = ${edition}`)
      if (notetypes.length > 0)
        await run.execute(sql`
        INSERT INTO "decks_note_search_notetypes" ("edition", "id", "notetype")
        SELECT ${edition}, "id", "notetype"::jsonb
        FROM unnest(
          ${pgArray(notetypes.map((notetype) => clean(notetype.id)))}::text[],
          ${pgArray(notetypes.map((notetype) => json(notetype)))}::text[]
        ) AS "n" ("id", "notetype")
        ON CONFLICT ("edition", "id") DO NOTHING`)
      for (let start = 0; start < notes.length; start += BATCH) {
        const batch = notes.slice(start, start + BATCH)
        await run.execute(sql`
        INSERT INTO "decks_note_search" ("edition", "guid", "notetype", "search", "label", "fields")
        SELECT ${edition}, "guid", "notetype", "search", "label", "fields"::jsonb
        FROM unnest(
          ${pgArray(batch.map((note) => clean(note.guid)))}::text[],
          ${pgArray(batch.map((note) => clean(note.notetype)))}::text[],
          ${pgArray(batch.map((note) => clean(note.fields.map((field) => field.text).join('\n'))))}::text[],
          ${pgArray(batch.map((note) => clean(note.label)))}::text[],
          ${pgArray(batch.map((note) => json(note.fields.map((field) => [field.name, field.html]))))}::text[]
        ) AS "n" ("guid", "notetype", "search", "label", "fields")
        ON CONFLICT ("edition", "guid") DO UPDATE SET
          "notetype" = EXCLUDED."notetype", "search" = EXCLUDED."search", "label" = EXCLUDED."label",
          "fields" = EXCLUDED."fields"`)
      }
    },
    async search(edition: RecordId, query: string, limit: number): Promise<StoredNote[]> {
      const patterns = queryPatterns(query)
      if (patterns.length === 0) return []
      const found = await payload.db.drizzle.execute<Row>(sql`
      SELECT "guid", "notetype", "fields" FROM "decks_note_search"
      WHERE "edition" = ${edition} AND "search" LIKE ALL (${pgArray(patterns)}::text[])
      ORDER BY "guid" LIMIT ${limit}`)
      return found.rows.map(stored)
    },
    async note(edition: RecordId, guid: string): Promise<StoredNote | null> {
      const found = await payload.db.drizzle.execute<Row>(sql`
      SELECT "guid", "notetype", "fields" FROM "decks_note_search"
      WHERE "edition" = ${edition} AND "guid" = ${clean(guid)}`)
      const row = found.rows[0]
      return row ? stored(row) : null
    },
    async notetypes(edition: RecordId, ids: readonly string[]): Promise<Notetype[]> {
      if (ids.length === 0) return []
      const found = await payload.db.drizzle.execute<{ notetype: unknown }>(sql`
      SELECT "notetype" FROM "decks_note_search_notetypes"
      WHERE "edition" = ${edition} AND "id" = ANY (${pgArray(ids.map(clean))}::text[])
      ORDER BY "id"`)
      return found.rows.flatMap((row) => {
        const notetype = toNotetype(row.notetype)
        return notetype ? [notetype] : []
      })
    },
  }
}
