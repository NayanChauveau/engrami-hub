import type { CountRow, FetchCount } from '../../application/stats'

export interface DeckStatsCounter {
  add(key: FetchCount): void
  flush(): Promise<void>
  /** The sum of the counts not yet written. */
  pending(): number
}

const SEPARATOR = '\u0000' // an edition code cannot contain it

const keyOf = (c: FetchCount): string => [c.deck, c.edition, c.day, c.metric].join(SEPARATOR)

const compare = (a: string | number, b: string | number): number => (a < b ? -1 : a > b ? 1 : 0)

const byKey = (a: CountRow, b: CountRow): number =>
  compare(a.deck, b.deck) ||
  compare(a.edition, b.edition) ||
  compare(a.day, b.day) ||
  compare(a.metric, b.metric)

/**
 * Counts deck.json requests in memory. `add` is synchronous and never throws, so serving never waits
 * on the database. `flush` takes the current counts before writing; if the write fails they are put
 * back, so nothing is lost and nothing is written twice. Rows are handed out sorted, so concurrent
 * multi-row upserts lock in the same order.
 */
export function deckStatsCounter(options: {
  write: (rows: CountRow[]) => Promise<void>
  warn: (error: unknown, pending: number) => void
}): DeckStatsCounter {
  let counts = new Map<string, CountRow>()
  // the flush now writing, or the last one queued behind it
  let tail: Promise<void> | null = null

  const addTo = (map: Map<string, CountRow>, row: CountRow): void => {
    const key = keyOf(row)
    const existing = map.get(key)
    if (existing) existing.count += row.count
    else map.set(key, { ...row })
  }

  const pending = (): number => {
    let total = 0
    for (const row of counts.values()) total += row.count
    return total
  }

  const flushOnce = async (): Promise<void> => {
    if (counts.size === 0) return
    const taken = counts
    counts = new Map()
    const rows = [...taken.values()].sort(byKey)
    try {
      await options.write(rows)
    } catch (error) {
      for (const row of rows) addTo(counts, row)
      try {
        options.warn(error, pending())
      } catch {
        // a failing logger must not turn a kept flush into a crash
      }
    }
  }

  return {
    add(key) {
      try {
        addTo(counts, { ...key, count: 1 })
      } catch {
        // counting is best effort: a request never fails because of it
      }
    },
    flush() {
      // flushOnce never rejects. Idle: the counts are taken now. Otherwise: after the flush in flight
      const run = (tail ? tail.then(flushOnce) : flushOnce()).finally(() => {
        if (tail === run) tail = null
      })
      tail = run
      return run
    },
    pending,
  }
}

/**
 * Flushes every `intervalMs`, and on SIGTERM / SIGINT with `onSignal`. Returns `stop`.
 *
 * A signal listener switches off Node's default "exit on signal". `next start` registers its own
 * SIGINT / SIGTERM listeners (start-server.js: close the server, then `process.exit`), unless
 * NEXT_MANUAL_SIG_HANDLE is set. So a signal is only listened to when another listener is already
 * there: the process then still ends as that listener decides, and the flush is best effort (it may
 * be cut short by the exit). When nobody listens, we add none, so the default exit is kept.
 */
export function startDeckStatsFlush(
  counter: DeckStatsCounter,
  options: { intervalMs: number; onSignal?: boolean },
): () => void {
  const flush = (): void => {
    void counter.flush()
  }
  const timer = setInterval(flush, options.intervalMs)
  timer.unref()
  const signals = (['SIGTERM', 'SIGINT'] as const).filter(
    (signal) => options.onSignal && process.listenerCount(signal) > 0,
  )
  for (const signal of signals) process.on(signal, flush)
  return () => {
    clearInterval(timer)
    for (const signal of signals) process.removeListener(signal, flush)
  }
}
