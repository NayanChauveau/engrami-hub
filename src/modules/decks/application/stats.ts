import type { DeckStatMetric, FetchMetric } from '../domain/stats'
import type { RecordId } from '../domain/model'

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
