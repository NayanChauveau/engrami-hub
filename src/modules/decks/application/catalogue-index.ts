import type { RecordId } from '../domain/model'

/**
 * The catalogue's read model: one searchable row per approved deck, rebuilt from the collections
 * at any time. Every write that changes what a catalogue row shows calls `upsertDeck`.
 */
export interface CatalogueIndex {
  /** Rewrites the deck's row from the collections (removes it if the deck is not shown). */
  upsertDeck(deck: RecordId): Promise<void>
}
