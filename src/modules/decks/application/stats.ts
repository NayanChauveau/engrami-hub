import { addDays, daysBetween, utcDay, weekStart } from '../domain/stats'
import type { DeckStatMetric, FetchMetric } from '../domain/stats'
import type { RecordId } from '../domain/model'
import { authorDeck } from './author-space'
import type { DecksDeps } from './ports'
import type { RatingSummary } from './ratings'

/** One deck.json request that counts: the edition is its code, the day a UTC date. */
export interface FetchCount {
  deck: RecordId
  edition: string
  day: string
  metric: FetchMetric
}

export interface CountRow extends FetchCount {
  count: number
}

/** The deck statistics' storage. */
export interface StatsStore {
  /** Adds the counts in one statement. A row whose deck and edition code match no edition is dropped. */
  add(rows: readonly CountRow[]): Promise<void>
  /** For every edition, its follow count as metric `follows` on `day`. Replaces, and writes zeros too. */
  snapshotFollows(day: string): Promise<void>
  /** The days from `from` (included). */
  daily(
    deck: RecordId,
    from: string,
  ): Promise<{ edition: string; day: string; metric: DeckStatMetric; count: number }[]>
  /** All-time sums per edition and metric, with the first day counted. */
  totals(
    deck: RecordId,
  ): Promise<{ edition: string; metric: FetchMetric; count: number; first: string }[]>
  /** Live follows per edition, for the editions with a latest version. */
  editionFollows(deck: RecordId): Promise<{ edition: string; count: number }[]>
  /** Live distinct accounts following at least one edition of the deck. */
  followers(deck: RecordId): Promise<number>
}

export interface StatsDeps {
  store: StatsStore
  ratings: (deck: RecordId) => Promise<RatingSummary>
  clock: () => Date
}

export interface FetchTotals {
  installs: number
  updates: number
  unknown: number
}

export interface DeckStats {
  /** Live, distinct accounts. */
  followers: number
  /** The visible ratings' average and count; null without any. */
  rating: RatingSummary | null
  /** Estimate: the average daily `check` sum over the 7 full days before today; null for a deck under a day old. */
  active: number | null
  /** Today and the 29 days before. */
  last30: FetchTotals
  allTime: FetchTotals & { since: string | null }
  /** Exactly 12 Monday weeks, oldest first, the last one containing today. */
  weeks: { start: string; follows: number | null; installs: number; active: number | null }[]
  /** Sorted by code: all-time installs and live follows. */
  editions: { code: string; installs: number; follows: number }[]
}

const WEEKS = 12
const ACTIVE_DAYS = 7
const LAST_DAYS = 30

const sum = (values: Iterable<number>): number => {
  let total = 0
  for (const value of values) total += value
  return total
}

/** An author's statistics of one of their decks (the caller has checked the ownership). */
export async function deckStats(deps: StatsDeps, deck: RecordId): Promise<DeckStats> {
  const today = utcDay(deps.clock())
  const thisWeek = weekStart(today)
  const [daily, totals, editionFollows, followers, summary] = await Promise.all([
    deps.store.daily(deck, addDays(thisWeek, -7 * (WEEKS - 1))),
    deps.store.totals(deck),
    deps.store.editionFollows(deck),
    deps.store.followers(deck),
    deps.ratings(deck),
  ])

  const since = totals.reduce<string | null>(
    (first, row) => (first === null || row.first < first ? row.first : first),
    null,
  )
  const all = (metric: FetchMetric) =>
    sum(totals.filter((row) => row.metric === metric).map((row) => row.count))
  const inDays = (metric: DeckStatMetric, from: string, to: string) =>
    sum(
      daily
        .filter((row) => row.metric === metric && row.day >= from && row.day <= to)
        .map((row) => row.count),
    )

  const last30From = addDays(today, 1 - LAST_DAYS)
  const yesterday = addDays(today, -1)
  const young = since === null || since >= today
  const activeDays = since === null ? 0 : Math.min(ACTIVE_DAYS, daysBetween(since, today))
  const active =
    young || activeDays === 0
      ? null
      : Math.round(inDays('check', addDays(today, -activeDays), yesterday) / activeDays)

  const weeks = Array.from({ length: WEEKS }, (_, index) => {
    const start = addDays(thisWeek, -7 * (WEEKS - 1 - index))
    const end = addDays(start, 6)
    const latest = new Map<string, { day: string; count: number }>()
    for (const row of daily) {
      if (row.metric !== 'follows' || row.day < start || row.day > end) continue
      const seen = latest.get(row.edition)
      if (!seen || row.day > seen.day) latest.set(row.edition, { day: row.day, count: row.count })
    }
    // Full days of the week on or after the first count and before today.
    const first = since !== null && since > start ? since : start
    const last = end < yesterday ? end : yesterday
    const fullDays = since === null ? 0 : Math.max(0, daysBetween(first, last) + 1)
    return {
      start,
      follows: latest.size === 0 ? null : sum([...latest.values()].map((v) => v.count)),
      installs: inDays('install', start, end),
      active: fullDays === 0 ? null : inDays('check', first, last) / fullDays,
    }
  })

  const codes = new Set([...totals.map((r) => r.edition), ...editionFollows.map((r) => r.edition)])
  const editions = [...codes].sort().map((code) => ({
    code,
    installs: sum(
      totals.filter((r) => r.edition === code && r.metric === 'install').map((r) => r.count),
    ),
    follows: editionFollows.find((r) => r.edition === code)?.count ?? 0,
  }))

  return {
    followers,
    rating: summary.count === 0 ? null : summary,
    active,
    last30: {
      installs: inDays('install', last30From, today),
      updates: inDays('update', last30From, today),
      unknown: inDays('unknown', last30From, today),
    },
    allTime: { installs: all('install'), updates: all('update'), unknown: all('unknown'), since },
    weeks,
    editions,
  }
}

/**
 * The statistics of one of the customer's decks: the same ownership check as `authorDeck`
 * (`not_found` for another author's deck or an unknown one), before anything is read.
 */
export async function authorDeckStats(
  decks: DecksDeps,
  stats: StatsDeps,
  customerId: RecordId,
  deckId: string,
): Promise<DeckStats> {
  const { deck } = await authorDeck(decks, customerId, deckId)
  return deckStats(stats, deck.id)
}
