import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mock, test } from 'node:test'
import {
  addDays,
  daysBetween,
  fetchMetric,
  utcDay,
  weekStart,
} from '../src/modules/decks/domain/stats'
import { deckStatsCounter, startDeckStatsFlush } from '../src/modules/decks/adapters/stats/counter'
import { decksModule } from '../src/modules/decks/module'
import { deckFetchCounter, statsFlushMs } from '../src/modules/decks/composition'
import { authorDeckStats, deckStats } from '../src/modules/decks/application/stats'
import { chooseHandle, createDeck } from '../src/modules/decks/application/decks'
import { DecksError } from '../src/modules/decks/domain/errors'
import { inMemoryDecksStore } from './support/in-memory-decks'
import type {
  CountRow,
  FetchCount,
  StatsDeps,
  StatsStore,
} from '../src/modules/decks/application/stats'
import type { RatingSummary } from '../src/modules/decks/application/ratings'
import { TEST_TAGS, taggingDeps } from './support/in-memory-tags'

void test('fetchMetric: the spec table, 200 and 304 alike', () => {
  const ua = 'Engrami'
  assert.equal(fetchMetric({ userAgent: ua, fetchHeader: 'install', ifNoneMatch: null }), 'install')
  assert.equal(fetchMetric({ userAgent: ua, fetchHeader: 'update', ifNoneMatch: null }), 'update')
  assert.equal(fetchMetric({ userAgent: ua, fetchHeader: 'apply', ifNoneMatch: null }), null)
  assert.equal(fetchMetric({ userAgent: ua, fetchHeader: 'check', ifNoneMatch: '"a"' }), 'check')
  assert.equal(fetchMetric({ userAgent: ua, fetchHeader: null, ifNoneMatch: '"a"' }), 'check')
  assert.equal(fetchMetric({ userAgent: ua, fetchHeader: null, ifNoneMatch: null }), 'unknown')
})

void test('fetchMetric: apply is never counted, whatever its spelling or If-None-Match', () => {
  const ua = 'Engrami'
  for (const fetchHeader of ['apply', 'APPLY', ' apply '])
    for (const ifNoneMatch of [null, '"a"'])
      assert.equal(fetchMetric({ userAgent: ua, fetchHeader, ifNoneMatch }), null, fetchHeader)
})

void test('fetchMetric: only the add-on is counted', () => {
  for (const userAgent of [null, '', 'Mozilla/5.0', 'engrami', 'Engrami/2', 'curl/8'])
    assert.equal(fetchMetric({ userAgent, fetchHeader: 'install', ifNoneMatch: null }), null)
})

void test('fetchMetric: an odd header value falls back to the no-header rule', () => {
  const ua = 'Engrami'
  assert.equal(
    fetchMetric({ userAgent: ua, fetchHeader: ' INSTALL ', ifNoneMatch: null }),
    'install',
  )
  assert.equal(fetchMetric({ userAgent: ua, fetchHeader: 'foo', ifNoneMatch: '"a"' }), 'check')
  assert.equal(fetchMetric({ userAgent: ua, fetchHeader: '', ifNoneMatch: null }), 'unknown')
  assert.equal(
    fetchMetric({ userAgent: ua, fetchHeader: 'install, check', ifNoneMatch: null }),
    'unknown',
  )
})

void test('utcDay, weekStart, addDays: UTC days, Monday weeks', () => {
  assert.equal(utcDay(new Date('2026-12-24T23:59:59.999Z')), '2026-12-24')
  assert.equal(utcDay(new Date('2026-12-25T00:00:00.000Z')), '2026-12-25')
  assert.equal(weekStart('2026-12-24'), '2026-12-21') // Thursday → Monday
  assert.equal(weekStart('2026-12-21'), '2026-12-21')
  assert.equal(weekStart('2026-12-27'), '2026-12-21') // Sunday
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2026-03-01', -1), '2026-02-28')
  assert.equal(daysBetween('2026-12-21', '2026-12-24'), 3)
})

void test('day arithmetic refuses a malformed or impossible day instead of guessing', () => {
  for (const day of [
    '',
    'x',
    '2026-12',
    '2026-1-5',
    '2026-12-24T00:00',
    '2026-02-30',
    '2026-13-01',
  ])
    for (const call of [
      () => addDays(day, 1),
      () => weekStart(day),
      () => daysBetween(day, '2026-12-24'),
      () => daysBetween('2026-12-24', day),
    ])
      assert.throws(call, /day/, day)
})

const noop = (): undefined => undefined

const key = (over: Partial<FetchCount> = {}): FetchCount => ({
  deck: 1,
  edition: 'fr',
  day: '2026-12-24',
  metric: 'check',
  ...over,
})

void test('counter: same key adds up, one row per key, cleared after a flush', async () => {
  const written: CountRow[][] = []
  const counter = deckStatsCounter({
    write: async (rows) => {
      written.push(rows)
    },
    warn: noop,
  })
  counter.add(key())
  counter.add(key())
  counter.add(key({ metric: 'install' }))
  assert.equal(counter.pending(), 3)
  await counter.flush()
  assert.deepEqual(written[0]?.map((r) => [r.metric, r.count]).sort(), [
    ['check', 2],
    ['install', 1],
  ])
  assert.equal(counter.pending(), 0)
  await counter.flush()
  assert.equal(written.length, 1)
})

void test('counter: rows are handed out sorted by deck, edition, day, metric', async () => {
  const written: CountRow[][] = []
  const counter = deckStatsCounter({
    write: async (rows) => {
      written.push(rows)
    },
    warn: noop,
  })
  counter.add(key({ deck: 2 }))
  counter.add(key())
  counter.add(key({ metric: 'update' }))
  counter.add(key({ day: '2026-12-23' }))
  counter.add(key({ edition: 'en' }))
  counter.add(key({ metric: 'install' }))
  await counter.flush()
  assert.deepEqual(
    written[0]?.map((r) => [r.deck, r.edition, r.day, r.metric]),
    [
      [1, 'en', '2026-12-24', 'check'],
      [1, 'fr', '2026-12-23', 'check'],
      [1, 'fr', '2026-12-24', 'check'],
      [1, 'fr', '2026-12-24', 'install'],
      [1, 'fr', '2026-12-24', 'update'],
      [2, 'fr', '2026-12-24', 'check'],
    ],
  )
})

void test('counter: a failed flush keeps its counts and warns; the next one writes them once', async () => {
  let fail = true
  const written: CountRow[] = []
  const warnings: number[] = []
  const counter = deckStatsCounter({
    write: async (rows) => {
      if (fail) throw new Error('db down')
      written.push(...rows)
    },
    warn: (_e, pending) => warnings.push(pending),
  })
  counter.add(key())
  await counter.flush()
  assert.deepEqual(warnings, [1])
  assert.equal(counter.pending(), 1)
  counter.add(key())
  fail = false
  await counter.flush()
  assert.deepEqual(
    written.map((r) => r.count),
    [2],
  )
})

void test('counter: counts added during a write are kept for the next flush, never doubled', async () => {
  const releases: (() => void)[] = []
  const written: CountRow[] = []
  const counter = deckStatsCounter({
    write: (rows) =>
      new Promise<void>((done) => {
        releases.push(() => {
          written.push(...rows)
          done()
        })
      }),
    warn: noop,
  })
  counter.add(key())
  const first = counter.flush()
  counter.add(key())
  counter.add(key())
  const second = counter.flush() // waits for the first
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(releases.length, 1)
  releases[0]?.()
  await first
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(releases.length, 2)
  releases[1]?.()
  await second
  assert.deepEqual(
    written.map((r) => r.count),
    [1, 2],
  )
  assert.equal(counter.pending(), 0)
})

void test('counter: a write that never settles times out, keeps its counts and does not stall later flushes', async () => {
  let hang = true
  const written: CountRow[] = []
  const warnings: unknown[] = []
  const counter = deckStatsCounter({
    write: (rows) => {
      if (hang) return new Promise<void>(noop) // never settles
      written.push(...rows)
      return Promise.resolve()
    },
    warn: (error) => warnings.push(error),
    timeoutMs: 20,
  })
  counter.add(key())
  await counter.flush()
  assert.equal(warnings.length, 1)
  assert.match(String(warnings[0]), /timed out/)
  assert.equal(counter.pending(), 1)
  hang = false
  counter.add(key())
  await counter.flush()
  assert.deepEqual(
    written.map((r) => r.count),
    [2],
  )
})

void test('counter: add never throws while the database is failing', async () => {
  const counter = deckStatsCounter({
    write: () => Promise.reject(new Error('x')),
    warn: noop,
  })
  const returned = (counter as { add(k: FetchCount): unknown }).add(key())
  assert.equal(returned, undefined)
  const flushing = counter.flush()
  const returnedWhileFlushing = (counter as { add(k: FetchCount): unknown }).add(key())
  assert.equal(returnedWhileFlushing, undefined)
  await flushing
  assert.equal(counter.pending(), 2)
})

void test('counter: a throwing warn does not break the flush', async () => {
  const counter = deckStatsCounter({
    write: () => Promise.reject(new Error('x')),
    warn: () => {
      throw new Error('logger down')
    },
  })
  counter.add(key())
  await counter.flush()
  assert.equal(counter.pending(), 1)
})

void test('startDeckStatsFlush: flushes on the interval and stops', async () => {
  let flushes = 0
  const counter = {
    add: noop,
    pending: () => 0,
    flush: () => {
      flushes++
      return Promise.resolve()
    },
  }
  const stop = startDeckStatsFlush(counter, { intervalMs: 5 })
  await new Promise((resolve) => setTimeout(resolve, 40))
  stop()
  const after = flushes
  assert.ok(after >= 1)
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(flushes, after)
})

void test('startDeckStatsFlush: onSignal flushes next to an existing handler, and stop removes the listeners', () => {
  let flushes = 0
  const counter = {
    add: noop,
    pending: () => 0,
    flush: () => {
      flushes++
      return Promise.resolve()
    },
  }
  // A stand-in for `process`: the real one's listeners are never touched.
  const signals = new EventEmitter()
  // Stands for the server's own handler, which is the one that ends the process.
  let bystander = 0
  signals.on('SIGTERM', () => bystander++)
  signals.on('SIGINT', () => bystander++)
  const known = new Set(signals.listeners('SIGTERM'))
  const stop = startDeckStatsFlush(counter, { intervalMs: 60_000, onSignal: true, signals })
  assert.equal(signals.listenerCount('SIGTERM'), 2)
  assert.equal(signals.listenerCount('SIGINT'), 2)
  // Only the listener the flush added: the others would end the process.
  for (const listener of signals.listeners('SIGTERM'))
    if (!known.has(listener)) (listener as (signal: string) => void)('SIGTERM')
  assert.equal(flushes, 1)
  assert.equal(bystander, 0)
  stop()
  assert.equal(signals.listenerCount('SIGTERM'), 1)
  assert.equal(signals.listenerCount('SIGINT'), 1)
})

void test('startDeckStatsFlush: adds no signal listener when nothing else handles the signal (the default exit stays)', () => {
  const counter = { add: noop, pending: () => 0, flush: () => Promise.resolve() }
  const signals = new EventEmitter()
  const stop = startDeckStatsFlush(counter, { intervalMs: 60_000, onSignal: true, signals })
  assert.equal(signals.listenerCount('SIGTERM'), 0)
  assert.equal(signals.listenerCount('SIGINT'), 0)
  stop()
})

type Daily = Awaited<ReturnType<StatsStore['daily']>>
type Totals = Awaited<ReturnType<StatsStore['totals']>>

const statsDeps = (
  data: {
    daily?: Daily
    totals?: Totals
    editionFollows?: { edition: string; count: number }[]
    rating?: RatingSummary
    now?: string
  } = {},
): StatsDeps => ({
  store: {
    add: () => Promise.resolve(),
    snapshotFollows: () => Promise.resolve(),
    daily: (_deck, from) => Promise.resolve((data.daily ?? []).filter((r) => r.day >= from)),
    totals: () => Promise.resolve(data.totals ?? []),
    editionFollows: () => Promise.resolve(data.editionFollows ?? []),
    followers: () => Promise.resolve(3),
  },
  ratings: () => Promise.resolve(data.rating ?? { average: 0, count: 0 }),
  clock: () => new Date(data.now ?? '2026-12-24T10:00:00Z'), // a Thursday by default
})

const row = (edition: string, day: string, metric: Daily[number]['metric'], count: number) => ({
  edition,
  day,
  metric,
  count,
})

void test('deckStats: 12 Monday weeks ending this week, zeros for a young deck', async () => {
  const stats = await deckStats(statsDeps(), 1)
  assert.equal(stats.weeks.length, 12)
  assert.equal(stats.weeks[11]?.start, '2026-12-21')
  assert.equal(stats.weeks[0]?.start, '2026-10-05')
  assert.deepEqual(
    stats.weeks.map((w) => w.installs),
    Array(12).fill(0),
  )
  assert.equal(stats.active, null)
  assert.equal(stats.followers, 3)
  assert.deepEqual(stats.allTime, { installs: 0, updates: 0, unknown: 0, since: null })
})

void test('deckStats: the reviews’ average and count, null without any', async () => {
  const rated = await deckStats(statsDeps({ rating: { average: 4.25, count: 12 } }), 1)
  assert.deepEqual(rated.rating, { average: 4.25, count: 12 })
  const none = await deckStats(statsDeps({ rating: { average: 0, count: 0 } }), 1)
  assert.equal(none.rating, null)
})

void test('deckStats: active installs average the 7 full days before today, today excluded', async () => {
  const days = ['17', '18', '19', '20', '21', '22', '23']
  const daily = [
    ...days.map((d) => row('fr', `2026-12-${d}`, 'check', 10)),
    row('fr', '2026-12-24', 'check', 500),
  ]
  const totals: Totals = [{ edition: 'fr', metric: 'check', count: 570, first: '2026-12-01' }]
  assert.equal((await deckStats(statsDeps({ daily, totals }), 1)).active, 10)
  const two = [...daily, row('fr-x', '2026-12-23', 'check', 4)]
  assert.equal((await deckStats(statsDeps({ daily: two, totals }), 1)).active, 11) // round(74 / 7)
})

void test('deckStats: unknown is separate, never part of installs; last 30 days bounded', async () => {
  const daily = [
    row('fr', '2026-11-25', 'install', 3),
    row('fr', '2026-11-24', 'install', 5),
    row('fr', '2026-12-24', 'unknown', 7),
  ]
  const totals: Totals = [
    { edition: 'fr', metric: 'install', count: 8, first: '2026-11-24' },
    { edition: 'fr', metric: 'unknown', count: 7, first: '2026-12-24' },
  ]
  const stats = await deckStats(statsDeps({ daily, totals }), 1)
  assert.deepEqual(stats.last30, { installs: 3, updates: 0, unknown: 7 })
  assert.deepEqual(stats.allTime, { installs: 8, updates: 0, unknown: 7, since: '2026-11-24' })
})

void test('deckStats: follows per week are the latest snapshot of the week, summed over editions', async () => {
  const daily = [
    row('fr', '2026-12-15', 'follows', 2),
    row('fr', '2026-12-17', 'follows', 4),
    row('fr-x', '2026-12-16', 'follows', 1),
  ]
  const stats = await deckStats(statsDeps({ daily }), 1)
  assert.equal(stats.weeks[10]?.start, '2026-12-14')
  assert.equal(stats.weeks[10].follows, 5)
  assert.equal(stats.weeks[11]?.follows, null)
})

void test('deckStats: this week’s active average divides by the full days so far', async () => {
  const daily = [
    row('fr', '2026-12-21', 'check', 9),
    row('fr', '2026-12-22', 'check', 9),
    row('fr', '2026-12-23', 'check', 9),
    row('fr', '2026-12-24', 'check', 400),
  ]
  const totals: Totals = [{ edition: 'fr', metric: 'check', count: 427, first: '2026-12-01' }]
  const stats = await deckStats(statsDeps({ daily, totals }), 1)
  assert.equal(stats.weeks[11]?.active, 9)
})

void test('deckStats: editions sorted by code, all-time installs and live follows', async () => {
  const totals: Totals = [
    { edition: 'fr', metric: 'install', count: 6, first: '2026-12-01' },
    { edition: 'fr', metric: 'install', count: 2, first: '2026-12-01' },
    { edition: 'en', metric: 'check', count: 9, first: '2026-12-02' },
  ]
  const editionFollows = [
    { edition: 'fr', count: 4 },
    { edition: 'de', count: 1 },
  ]
  const stats = await deckStats(statsDeps({ totals, editionFollows }), 1)
  assert.deepEqual(stats.editions, [
    { code: 'de', installs: 0, follows: 1 },
    { code: 'en', installs: 0, follows: 0 },
    { code: 'fr', installs: 8, follows: 4 },
  ])
})

void test('deckStats: active installs do not divide by days before the first count', async () => {
  const daily = ['21', '22', '23'].map((d) => row('fr', `2026-12-${d}`, 'check', 10))
  const totals: Totals = [{ edition: 'fr', metric: 'check', count: 30, first: '2026-12-21' }]
  const stats = await deckStats(statsDeps({ daily, totals }), 1)
  assert.equal(stats.active, 10)
  assert.equal(stats.weeks[11]?.active, 10) // the 3 counted days of its first week
  assert.equal(stats.weeks[10]?.active, null) // a week wholly before the first count
})

void test('deckStats: on a Monday the current week has no full day yet', async () => {
  const daily = [row('fr', '2026-12-20', 'check', 10), row('fr', '2026-12-21', 'check', 300)]
  const totals: Totals = [{ edition: 'fr', metric: 'check', count: 310, first: '2026-12-14' }]
  const stats = await deckStats(statsDeps({ daily, totals, now: '2026-12-21T08:00:00Z' }), 1)
  assert.equal(stats.weeks[11]?.start, '2026-12-21')
  assert.equal(stats.weeks[11].active, null)
  assert.equal(stats.weeks[10]?.active, 10 / 7)
})

/** The bound parameters of a drizzle `sql` query: its chunks that are plain values. */
const paramsOf = (query: unknown): unknown[] =>
  ((query as { queryChunks?: unknown[] }).queryChunks ?? []).flatMap((chunk) =>
    typeof chunk === 'string' || typeof chunk === 'number'
      ? [chunk]
      : typeof chunk === 'object' && chunk !== null && 'queryChunks' in chunk
        ? paramsOf(chunk)
        : [],
  )

void test('the nightly job: slug, cron, queue, and it snapshots the follows of the UTC day', async () => {
  const task = decksModule.tasks?.find((t) => t.slug === 'decks-follows-snapshot')
  assert.ok(task)
  assert.deepEqual(task.schedule, [{ cron: '30 3 * * *', queue: 'decks' }])
  assert.ok(decksModule.queues?.includes('decks'))
  assert.equal(typeof task.handler, 'function')

  const queries: unknown[] = []
  const payload = {
    db: {
      drizzle: {
        execute: (query: unknown) => {
          queries.push(query)
          return Promise.resolve({ rows: [] })
        },
      },
    },
  }
  // 00:30 on the 25th in UTC is still the 24th west of Greenwich: the day is the UTC one.
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-24T23:59:59.000Z') })
  try {
    const handler = task.handler as (args: unknown) => Promise<{ output: unknown }>
    assert.deepEqual(await handler({ req: { payload } }), { output: {} })
  } finally {
    mock.timers.reset()
  }
  assert.equal(queries.length, 1)
  assert.ok(paramsOf(queries[0]).includes('2026-12-24T00:00:00Z'), String(paramsOf(queries[0])))
})

void test('statsFlushMs: a positive integer, otherwise 60 s', () => {
  const at = (value: string | undefined) => statsFlushMs({ DECK_STATS_FLUSH_MS: value })
  for (const bad of ['0', 'abc', '1.5', '', '-5', undefined])
    assert.equal(at(bad), 60_000, String(bad))
  assert.equal(at('250'), 250)
})

void test('deckFetchCounter: one shared counter and one timer; writes use the latest payload', async () => {
  const shared = globalThis as unknown as Record<symbol, unknown>
  const stateKey = Symbol.for('engrami.deckStats')
  const before = shared[stateKey]
  Reflect.deleteProperty(shared, stateKey)
  try {
    const starts: number[] = []
    const written: [string, number][] = []
    const deps = {
      start: ((_counter: unknown, options: { intervalMs: number }) => {
        starts.push(options.intervalMs)
        return noop
      }) as never,
      store: (payload: { name: string }) => ({
        add: (rows: readonly CountRow[]) => {
          written.push([payload.name, rows.length])
          return Promise.resolve()
        },
      }),
    }
    const first = { name: 'first' }
    const second = { name: 'second' }
    const countA = deckFetchCounter(first as never, { DECK_STATS_FLUSH_MS: '250' }, deps as never)
    const countB = deckFetchCounter(second as never, { DECK_STATS_FLUSH_MS: '999' }, deps as never)
    assert.deepEqual(starts, [250]) // started once, by the first call
    countA(key())
    countB(key())
    await (shared[stateKey] as { counter: { flush(): Promise<void> } }).counter.flush()
    assert.deepEqual(written, [['second', 1]]) // one merged row, the second caller's payload
  } finally {
    if (before === undefined) Reflect.deleteProperty(shared, stateKey)
    else shared[stateKey] = before
  }
})

void test('authorDeckStats: only the deck’s own author; another author or an unknown deck reads nothing', async () => {
  const decks = {
    store: inMemoryDecksStore(),
    ...taggingDeps(),
    random: (n: number) => new Uint8Array(n).fill(7),
    hash: (text: string) => text,
    clock: () => new Date('2026-12-24T10:00:00Z'),
  }
  await chooseHandle(decks, 1, 'alice')
  await chooseHandle(decks, 2, 'bob')
  const { deck } = await createDeck(decks, 1, 'verbs', TEST_TAGS)
  const asked: number[] = []
  const stats = statsDeps()
  stats.store.followers = (id) => {
    asked.push(id)
    return Promise.resolve(3)
  }
  assert.equal((await authorDeckStats(decks, stats, 1, 'verbs')).followers, 3)
  assert.deepEqual(asked, [deck.id])
  asked.length = 0
  for (const [customer, deckId] of [
    [2, 'verbs'], // another author's deck
    [3, 'verbs'], // no handle
    [1, 'unknown'],
    [1, 'Not Valid'],
  ] as const)
    await assert.rejects(
      authorDeckStats(decks, stats, customer, deckId),
      (error) => error instanceof DecksError && error.code === 'not_found',
      `${customer} ${deckId}`,
    )
  assert.deepEqual(asked, [], 'nothing was read for a refused request')
})
