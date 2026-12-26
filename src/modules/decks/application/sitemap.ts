/**
 * The decks' sitemap: the approved decks' pages, then the tags' pages that hold a deck, in pages
 * of at most `SITEMAP_ADDRESSES` addresses (the protocol's limit is 50,000 per file). Every entry
 * has one address per locale, so a page holds half as many entries. The order is the key's: the
 * decks by `deck`, then the tags by slug. The catalogue's refresh stores the plan (the counts and
 * the key that closes each page), so a request is one range read after a stored key: no count and
 * no offset at request time.
 */
export const SITEMAP_ADDRESSES = 50_000
/** The locales every entry is published in (fr, en). */
const LOCALES = 2

/** Entries (not addresses) on a page of `addresses` addresses. */
export const entriesPerPage = (addresses: number = SITEMAP_ADDRESSES): number =>
  Math.max(1, Math.floor(addresses / LOCALES))

export interface SitemapDeck {
  key: number
  handle: string
  deckId: string
  updatedAt: Date
}

export type SitemapEntry = ({ kind: 'deck' } & SitemapDeck) | { kind: 'tag'; slug: string }

/**
 * Where the pages start, as of the last refresh. `ends[i]` is the key of the last entry of page
 * i + 1 (a deck's key, then a tag's slug), for every page that is full.
 */
export interface SitemapPlan {
  perPage: number
  decks: number
  tags: number
  ends: readonly (number | string)[]
}

/** What the sitemap reads: the catalogue's read model, which holds approved, visible decks only. */
export interface SitemapSource {
  /** The plan the last refresh stored; null before the first one. */
  plan(): Promise<SitemapPlan | null>
  /**
   * The decks in the range (after, upTo] (null / undefined: open), in key order, at most `limit`:
   * one range read.
   */
  decksAfter(after: number | null, limit: number, upTo?: number): Promise<SitemapDeck[]>
  /** The slugs of the tags holding at least one deck in (after, upTo], in slug order. */
  tagsAfter(after: string | null, limit: number, upTo?: string): Promise<string[]>
}

export function sitemapService(source: SitemapSource) {
  /**
   * Before the first refresh there is no plan: the sitemap is one page, the first decks (a range
   * read, no count), until the refresh stores the real boundaries.
   */
  async function pageCount(): Promise<number> {
    const plan = await source.plan()
    return plan ? Math.ceil((plan.decks + plan.tags) / plan.perPage) : 1
  }

  /** The entries of page `page` (1-based); null when the page does not exist. */
  async function page(page: number): Promise<SitemapEntry[] | null> {
    if (!Number.isInteger(page) || page < 1) return null
    const plan = await source.plan()
    if (!plan) {
      if (page !== 1) return null
      const rows = await source.decksAfter(null, entriesPerPage())
      return rows.map((row) => ({ kind: 'deck', ...row }))
    }
    const { perPage, decks, tags } = plan
    const start = (page - 1) * perPage
    if (start >= decks + tags) return null
    const before = page === 1 ? null : (plan.ends[page - 2] ?? null)
    if (page > 1 && before === null) return null
    // The page is the range (before, end]: its own stored end key, so that a deck or tag removed
    // since the refresh never makes it run into the next page; the last page has no end. The limit
    // stays, so a tag added in the range cannot take the page past the cap (what does not fit
    // waits for the next refresh).
    const end = plan.ends[page - 1]
    const entries: SitemapEntry[] = []
    if (start < decks) {
      const rows = await source.decksAfter(
        typeof before === 'number' ? before : null,
        Math.min(perPage, decks - start),
        typeof end === 'number' ? end : undefined,
      )
      for (const row of rows) entries.push({ kind: 'deck', ...row })
    }
    const room = Math.min(perPage - entries.length, decks + tags - Math.max(start, decks))
    // Tags are in the range unless it closes on a deck.
    if (room > 0 && typeof end !== 'number') {
      const after = start >= decks && typeof before === 'string' ? before : null
      const rows = await source.tagsAfter(after, room, typeof end === 'string' ? end : undefined)
      for (const slug of rows) entries.push({ kind: 'tag', slug })
    }
    return entries
  }

  return { pageCount, page }
}
