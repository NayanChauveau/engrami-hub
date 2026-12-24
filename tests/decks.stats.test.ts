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
import type { CountRow, FetchCount } from '../src/modules/decks/application/stats'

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
  process.on('SIGTERM', owner)
  process.on('SIGINT', owner)
  try {
    const term = process.listenerCount('SIGTERM')
    const int = process.listenerCount('SIGINT')
    const stop = startDeckStatsFlush(counter, { intervalMs: 60_000, onSignal: true })
    assert.equal(process.listenerCount('SIGTERM'), term + 1)
    assert.equal(process.listenerCount('SIGINT'), int + 1)
    for (const listener of process.listeners('SIGTERM')) if (listener !== owner) listener('SIGTERM')
    assert.equal(flushes, 1)
    stop()
    assert.equal(process.listenerCount('SIGTERM'), term)
    assert.equal(process.listenerCount('SIGINT'), int)
  } finally {
    process.removeListener('SIGTERM', owner)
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
