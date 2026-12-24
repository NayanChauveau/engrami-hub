import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  addDays,
  daysBetween,
  fetchMetric,
  utcDay,
  weekStart,
} from '../src/modules/decks/domain/stats'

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
