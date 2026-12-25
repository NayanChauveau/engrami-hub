import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  bayesian,
  decodeCursor,
  encodeCursor,
  relevance,
  type CatalogueSortKey,
} from '../src/modules/decks/domain/ranking'

const mean = 4
const score = (o: {
  activeFollowers: number
  followers: number
  ratingSum: number
  ratingCount: number
  daysSinceUpdate: number
}) =>
  relevance({
    activeFollowers: o.activeFollowers,
    followers: o.followers,
    ratingBayes: bayesian({ sum: o.ratingSum, count: o.ratingCount, mean }),
    ratingCount: o.ratingCount,
    mean,
    daysSinceUpdate: o.daysSinceUpdate,
  })

void test('bayesian pulls a single rating toward the site mean', () => {
  assert.ok(Math.abs(bayesian({ sum: 5, count: 1, mean: 4 }) - 4.0909) < 1e-4)
  assert.equal(bayesian({ sum: 0, count: 0, mean: 4 }), 4)
})

void test('a finished deck with active followers beats a fresh one with none', () => {
  const finished = score({
    activeFollowers: 100,
    followers: 150,
    ratingSum: 0,
    ratingCount: 0,
    daysSinceUpdate: 1095,
  })
  const fresh = score({
    activeFollowers: 0,
    followers: 0,
    ratingSum: 0,
    ratingCount: 0,
    daysSinceUpdate: 0,
  })
  assert.ok(finished > fresh)
})

void test('one 5-star review does not beat 200 reviews at 4.6', () => {
  const one = score({
    activeFollowers: 5,
    followers: 5,
    ratingSum: 5,
    ratingCount: 1,
    daysSinceUpdate: 30,
  })
  const many = score({
    activeFollowers: 5,
    followers: 5,
    ratingSum: 920,
    ratingCount: 200,
    daysSinceUpdate: 30,
  })
  assert.ok(many > one)
})

void test('the freshness bonus decays with age', () => {
  const at = (daysSinceUpdate: number) =>
    score({ activeFollowers: 1, followers: 1, ratingSum: 0, ratingCount: 0, daysSinceUpdate })
  assert.ok(at(0) > at(365) && at(365) > at(1000))
})

void test('cursors round-trip for numeric and name sorts', () => {
  const numeric = { deck: 42, value: 3.5 }
  assert.deepEqual(decodeCursor('rating', encodeCursor('rating', numeric)), numeric)
  const named = { deck: 7, value: 'etre' }
  assert.deepEqual(decodeCursor('name', encodeCursor('name', named)), named)
})

void test('decodeCursor returns null on anything malformed, never throws', () => {
  const b64 = (v: unknown) => btoa(JSON.stringify(v)).replace(/=+$/, '')
  const sort: CatalogueSortKey = 'followers'
  const wrongSort = encodeCursor('newest', { deck: 1, value: 2 })
  for (const raw of [
    'garbage',
    '',
    '%%%',
    b64(null),
    b64([]),
    b64('x'),
    b64({ sort, value: 1 }),
    b64({ sort, value: 1, deck: '1' }),
    b64({ sort, value: 1, deck: 1.5 }),
    b64({ sort, value: '1', deck: 1 }),
    b64({ sort, value: null, deck: 1 }),
    b64({ sort, value: 1, deck: 0 }),
    b64({ sort, value: 1, deck: -3 }),
    b64({ sort: 'name', value: 1, deck: 1 }),
    wrongSort,
  ]) {
    assert.equal(decodeCursor(sort, raw), null, raw)
  }
  assert.equal(decodeCursor('name', b64({ sort: 'name', value: 5, deck: 1 })), null)
})

void test('relevance matches the formula exactly, and damps the rating term while few ratings', () => {
  const a = 7
  const f = 11
  const d = 200
  const none = relevance({
    activeFollowers: a,
    followers: f,
    ratingBayes: 4,
    ratingCount: 0,
    mean: 4,
    daysSinceUpdate: d,
  })
  const expected = Math.log(1 + a) + 0.5 * Math.log(1 + f) + 0.3 * Math.exp(-d / 365)
  assert.ok(Math.abs(none - expected) < 1e-9)
  const at = (ratingCount: number) =>
    relevance({
      activeFollowers: a,
      followers: f,
      ratingBayes: 4.5,
      ratingCount,
      mean: 4,
      daysSinceUpdate: d,
    }) - expected
  assert.ok(Math.abs(at(10) - 0.8 * 0.5) < 1e-9)
  assert.ok(Math.abs(at(5) - at(10) / 2) < 1e-9)
})
