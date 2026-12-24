import type { FetchMetric } from '../domain/stats'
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
