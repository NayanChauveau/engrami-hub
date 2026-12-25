/** Weight of the prior in the Bayesian rating: as many ratings as the site-wide mean is worth. */
const PRIOR_WEIGHT = 10

/** `(C·m + Σstars) / (C + n)`: a deck with few ratings stays near the site-wide mean `m`. */
export function bayesian(input: { sum: number; count: number; mean: number }): number {
  return (PRIOR_WEIGHT * input.mean + input.sum) / (PRIOR_WEIGHT + input.count)
}

/** The "relevant" score: followers dominate, then rating (damped while few), then freshness. */
export function relevance(input: {
  activeFollowers: number
  followers: number
  ratingBayes: number
  ratingCount: number
  mean: number
  daysSinceUpdate: number
}): number {
  return (
    Math.log(1 + input.activeFollowers) +
    0.5 * Math.log(1 + input.followers) +
    0.8 * (input.ratingBayes - input.mean) * Math.min(1, input.ratingCount / 10) +
    0.3 * Math.exp(-input.daysSinceUpdate / 365)
  )
}

export type CatalogueSortKey =
  'relevant' | 'followers' | 'rating' | 'newest' | 'updated' | 'name' | 'size'

/**
 * Where a page ended: the sort's value (a number, or the folded name for `name`; null when the
 * sort has no value to compare) and the deck id, the tie-break that makes the order total.
 */
export interface CursorKey {
  deck: number
  value: number | string | null
}

const toBase64Url = (text: string): string =>
  btoa(String.fromCharCode(...new TextEncoder().encode(text)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

/** Throws on anything that is not base64url of UTF-8 text. */
const fromBase64Url = (raw: string): string => {
  if (!/^[A-Za-z0-9_-]*$/.test(raw)) throw new Error('not base64url')
  const binary = atob(raw.replace(/-/g, '+').replace(/_/g, '/'))
  return new TextDecoder('utf-8', { fatal: true }).decode(
    Uint8Array.from(binary, (c) => c.charCodeAt(0)),
  )
}

export function encodeCursor(sort: CatalogueSortKey, key: CursorKey): string {
  return toBase64Url(JSON.stringify({ sort, value: key.value, deck: key.deck }))
}

/** The key a cursor holds for this sort, or null when it is malformed or from another sort. Never throws. */
export function decodeCursor(sort: CatalogueSortKey, raw: string): CursorKey | null {
  try {
    const parsed: unknown = JSON.parse(fromBase64Url(raw))
    if (typeof parsed !== 'object' || parsed === null) return null
    const { sort: cursorSort, value, deck } = parsed as Record<string, unknown>
    if (cursorSort !== sort) return null
    if (typeof deck !== 'number' || !Number.isSafeInteger(deck)) return null
    if (
      sort === 'name'
        ? typeof value !== 'string'
        : typeof value !== 'number' || !Number.isFinite(value)
    ) {
      return null
    }
    return { deck, value: value as number | string }
  } catch {
    return null
  }
}
