import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  addDays,
  daysBetween,
  fetchMetric,
  utcDay,
  weekStart,
} from '../src/modules/decks/domain/stats'
import { deckStatsCounter, startDeckStatsFlush } from '../src/modules/decks/adapters/stats/counter'
import { deckStats } from '../src/modules/decks/application/stats'
import type {
  CountRow,
  FetchCount,
  StatsDeps,
  StatsStore,
} from '../src/modules/decks/application/stats'
import type { RatingSummary } from '../src/modules/decks/application/ratings'

void test('fetchMetric: the spec table, 200 and 304 alike', () => {
  const ua = 'Engrami'
  assert.equal(fetchMetric({ userAgent: ua, fetchHeader: 'install', ifNoneMatch: null }), 'install')
  assert.equal(fetchMetric({ userAgent: ua, fetchHeader: 'update', ifNoneMatch: null }), 'update')
  assert.equal(fetchMetric({ userAgent: ua, fetchHeader: 'apply', ifNoneMatch: null }), null)
  assert.equal(fetchMetric({ userAgent: ua, fetchHeader: 'check', ifNoneMatch: '"a"' }), 'check')
  assert.equal(fetchMetric({ userAgent: ua, fetchHeader: null, ifNoneMatch: '"a"' }), 'check')
  assert.equal(fetchMetric({ userAgent: ua, fetchHeader: null, ifNoneMatch: null }), 'unknown')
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
  // Stands for the server's own handler, which is the one that ends the process.
  const owner = noop
  let bystander = 0
  const other = () => bystander++
  process.on('SIGTERM', owner)
  process.on('SIGINT', owner)
  process.on('SIGTERM', other)
  try {
    const term = process.listenerCount('SIGTERM')
    const int = process.listenerCount('SIGINT')
    const known = new Set(process.listeners('SIGTERM'))
    const stop = startDeckStatsFlush(counter, { intervalMs: 60_000, onSignal: true })
    assert.equal(process.listenerCount('SIGTERM'), term + 1)
    assert.equal(process.listenerCount('SIGINT'), int + 1)
    // Only the listener the flush added: the others (a runner's own, say) would end the process.
    for (const listener of process.listeners('SIGTERM'))
      if (!known.has(listener)) listener('SIGTERM')
    assert.equal(flushes, 1)
    assert.equal(bystander, 0)
    stop()
    assert.equal(process.listenerCount('SIGTERM'), term)
    assert.equal(process.listenerCount('SIGINT'), int)
  } finally {
    process.removeListener('SIGTERM', owner)
    process.removeListener('SIGTERM', other)
    process.removeListener('SIGINT', owner)
  }
})

void test('startDeckStatsFlush: adds no signal listener when nothing else handles the signal (the default exit stays)', () => {
  const counter = { add: noop, pending: () => 0, flush: () => Promise.resolve() }
  const saved = { SIGTERM: process.rawListeners('SIGTERM'), SIGINT: process.rawListeners('SIGINT') }
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.removeAllListeners(signal)
  try {
    const stop = startDeckStatsFlush(counter, { intervalMs: 60_000, onSignal: true })
    assert.equal(process.listenerCount('SIGTERM'), 0)
    assert.equal(process.listenerCount('SIGINT'), 0)
    stop()
  } finally {
    for (const signal of ['SIGTERM', 'SIGINT'] as const)
      for (const listener of saved[signal]) process.on(signal, listener as () => void)
  }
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
