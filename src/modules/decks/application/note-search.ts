import type { IndexedNote } from '../domain/note-index'
import type { Notetype } from '../domain/preview'
import type { RecordId } from '../domain/model'

/** Most notes one search returns. */
export const NOTE_SEARCH_LIMIT = 20

/**
 * A note found, as its first card reads (domain/note-index.ts `cardLabel`): the question its front
 * shows and the answer its back adds (empty when none). Never the guid: learners never see it.
 */
export interface NoteHit {
  guid: string
  question: string
  answer: string
}

/**
 * The per-edition search index of the notes of each edition's latest version, filled at publish
 * time (in the transaction that records the version) so a page never parses a deck.json.
 */
export interface NoteSearchStore {
  /**
   * Replaces the edition's notes and the notetypes they use; `db` is the transaction's handle when
   * there is one.
   */
  replace(
    edition: RecordId,
    notes: readonly IndexedNote[],
    notetypes: readonly Notetype[],
    db?: unknown,
  ): Promise<void>
  /**
   * The notes of the edition whose text holds every word of the query (folded as the index is),
   * at most `limit`, by guid, as stored.
   */
  search(edition: RecordId, query: string, limit: number): Promise<StoredNote[]>
  /** One note as stored: its fields' HTML in the notetype's order (`null`: no such note). */
  note(edition: RecordId, guid: string): Promise<StoredNote | null>
  /** The notetypes of the edition's latest version with these ids (those it has). */
  notetypes(edition: RecordId, ids: readonly string[]): Promise<Notetype[]>
}

export interface StoredNote {
  guid: string
  notetype: string
  /** `[field name, stored HTML]` pairs, in the notetype's order. */
  fields: readonly (readonly [string, string])[]
}
