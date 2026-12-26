/**
 * The decks' sitemap: the approved decks' pages, then the tags' pages that hold a deck, in pages
 * of at most `SITEMAP_ADDRESSES` addresses (the protocol's limit is 50,000 per file). Every entry
 * has one address per locale, so a page holds half as many entries. The order is the key's: the
 * decks by `deck`, then the tags by slug; a page starts after the last key of the one before it,
 * found in the index alone, and its rows are one range of that index (keyset).
 */
export const SITEMAP_ADDRESSES = 50_000
/** The locales every entry is published in (fr, en). */
const LOCALES = 2

export interface SitemapDeck {
  key: number
  handle: string
  deckId: string
  updatedAt: Date
}

export type SitemapEntry =
  { kind: 'deck'; handle: string; deckId: string; updatedAt: Date } | { kind: 'tag'; slug: string }

/** What the sitemap reads: the catalogue's read model, which holds approved, visible decks only. */
export interface SitemapSource {
  counts(): Promise<{ decks: number; tags: number }>
  /** The decks after this key (null: from the first), in key order. */
  decksAfter(after: number | null, limit: number): Promise<SitemapDeck[]>
  /** The slugs of the tags holding at least one deck, after this slug. */
  tagsAfter(after: string | null, limit: number): Promise<string[]>
  /** The key of the deck at this position (0-based) in key order; null past the end. */
  deckKeyAt(position: number): Promise<number | null>
  tagKeyAt(position: number): Promise<string | null>
}

export function sitemapService(source: SitemapSource, options: { addresses?: number } = {}) {
  const perPage = Math.max(1, Math.floor((options.addresses ?? SITEMAP_ADDRESSES) / LOCALES))

  /** How many pages the sitemap has (0 when there is nothing to list). */
  async function pageCount(): Promise<number> {
    const { decks, tags } = await source.counts()
    return Math.ceil((decks + tags) / perPage)
  }

  /** The entries of page `page` (1-based); null when the page does not exist. */
  async function page(page: number): Promise<SitemapEntry[] | null> {
    if (!Number.isInteger(page) || page < 1) return null
    const { decks, tags } = await source.counts()
    const start = (page - 1) * perPage
    if (start >= decks + tags) return null
    const entries: SitemapEntry[] = []
    if (start < decks) {
      const after = start === 0 ? null : await source.deckKeyAt(start - 1)
      const rows = await source.decksAfter(after, Math.min(perPage, decks - start))
      for (const row of rows) entries.push({ kind: 'deck', ...row })
    }
    const room = perPage - entries.length
    if (room > 0 && decks + tags > start + entries.length) {
      const before = start - decks // tags already listed by the previous pages
      const after = before > 0 ? await source.tagKeyAt(before - 1) : null
      for (const slug of await source.tagsAfter(after, room)) entries.push({ kind: 'tag', slug })
    }
    return entries
  }

  return { pageCount, page, perPage }
}
