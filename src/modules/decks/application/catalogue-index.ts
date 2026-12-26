import type { RecordId } from '../domain/model'
import type { CatalogueSortKey, CursorKey } from '../domain/ranking'
import type { TagSlug } from '../domain/tags'
import type { EditionCard } from './catalogue'

/** What the write paths need of the catalogue's read model: one deck's row rewritten. */
export interface CatalogueWrites {
  /**
   * Rewrites the deck's row from the collections: removes it when the deck is not approved (or has
   * nothing published yet). Work bounded by that deck; failures are thrown, the caller decides.
   */
  upsertDeck(deck: RecordId): Promise<void>
}

/**
 * `writes` whose failures never reach the caller: they go to `onError` with the deck id. A write
 * path keeps the read model up to date on a best-effort basis; the hourly repair rebuilds a row
 * that a failure left stale, and the user's action is never undone or refused because of it.
 */
export const forgiving = (
  writes: CatalogueWrites,
  onError: (error: unknown, deck: RecordId) => void,
): CatalogueWrites => ({
  async upsertDeck(deck) {
    try {
      await writes.upsertDeck(deck)
    } catch (error) {
      try {
        onError(error, deck)
      } catch {
        // A failing report must not fail the action either.
      }
    }
  },
})

/** Decks by their display edition's note count (thresholds in the adapter). */
export type SizeBucket = 'small' | 'medium' | 'large'

export const SIZE_BUCKETS: readonly SizeBucket[] = ['small', 'medium', 'large']

export interface CatalogueQuery {
  /** What the visitor typed: anything, never refused (empty or without a letter means browse). */
  text: string
  /** Every one of these shown tags (canonical slugs). */
  tags: readonly TagSlug[]
  /** At least one edition in one of these primary language subtags (`fr`, `en`…). */
  languages: readonly string[]
  license: string | null
  size: SizeBucket | null
  sort: CatalogueSortKey
  /** The page after this key, or (`before`) the page before it; both null for the first page. */
  after: CursorKey | null
  before: CursorKey | null
  /** Page size (the catalogue uses 20); clamped to 1–100. */
  limit: number
}

/** One catalogue row, as stored in the read model. */
export interface CatalogueRow {
  deck: RecordId
  handle: string
  deckId: string
  /** Of the display edition (the first by code). */
  name: string
  description: string | null
  icon: string | null
  license: string | null
  homepage: string | null
  /** Every published edition by code, for the card's choice of the visitor's language. */
  editions: EditionCard[]
  /** Primary language subtags of all editions, sorted. */
  languages: string[]
  tags: TagSlug[]
  /** The label of each of `tags`, in the same order (filled by the page's query). */
  tagLabels: string[]
  notes: number
  /** Bytes of the display edition's latest version. */
  size: number
  followers: number
  activeFollowers: number
  /** Visible reviews; null when there are none. */
  rating: { average: number; count: number } | null
  ratingBayes: number
  /** First approval, and the latest version received on any edition. */
  createdAt: Date
  updatedAt: Date
  score: number
  /** The author's account was deleted. */
  authorDeleted: boolean
}

/**
 * How many decks a page's query matches: exact up to 10,000, `'many'` above. A text search's
 * near spellings (no deck has its words) are counted only up to 1,000: `'over-cap'` above.
 */
export type CatalogueTotal = number | 'many' | 'over-cap'

export interface IndexPage {
  rows: CatalogueRow[]
  total: CatalogueTotal
  next: CursorKey | null
  previous: CursorKey | null
}

/** A tag's counts, refreshed by the periodic job. */
export interface TagCount {
  slug: TagSlug
  label: string
  decks: number
  followers: number
}

/**
 * The catalogue's read model: one searchable row per approved deck, rebuilt from the collections
 * at any time. Every write that changes what a catalogue row shows calls `upsertDeck`.
 */
export interface CatalogueIndex extends CatalogueWrites {
  /** Removes the deck's row (a future deletion path). */
  removeDeck(deck: RecordId): Promise<void>
  /**
   * Recreates every row from the collections, `batchSize` decks per statement, then the counts
   * (`tag_counts`, the site-wide mean and the languages list). A repair tool and the migration's.
   */
  rebuildAll(batchSize?: number): Promise<void>
  /**
   * The hourly repair and refresh, `batchSize` rows per statement: rewrites the rows of the decks
   * whose deck, edition or author changed since the last successful run (a watermark), rewrites or
   * removes the rows whose deck left the catalogue or whose tags drifted, recomputes the counters
   * that age or depend on the whole site (active followers, the mean `m`, ratings, score), then
   * `tag_counts` and the languages list. A failed write path's row is healed within one run.
   */
  refreshCounters(batchSize?: number): Promise<void>
  /** A page of the catalogue. Never throws on what a visitor can type or tamper with. */
  query(input: CatalogueQuery): Promise<IndexPage>
  /** The most followed tags. */
  topTags(limit: number): Promise<TagCount[]>
  /** A tag's counts, null when no shown deck has it (as of the last refresh). */
  tagInfo(slug: TagSlug): Promise<TagCount | null>
  /** Primary language subtags of the catalogue's decks, sorted (as of the last refresh). */
  languages(): Promise<string[]>
}
