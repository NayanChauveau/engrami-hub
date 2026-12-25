import assert from 'node:assert/strict'
import { test } from 'node:test'
import { proposalOutcome, tagSlug, validateAuthorTags } from '../src/modules/decks/domain/tags'

const base = { proposers: 3, blocked: false, banned: false, shownCount: 4, alreadyShown: false }

void test('tagSlug folds, strips accents and joins runs with one hyphen', () => {
  assert.deepEqual(tagSlug('JLPT N5'), { ok: true, value: 'jlpt-n5' })
  assert.deepEqual(tagSlug('Japonais '), { ok: true, value: 'japonais' })
  assert.deepEqual(tagSlug('  Médecine / Anatomie!! '), { ok: true, value: 'medecine-anatomie' })
})

void test('tagSlug rejects what is too short, too long or empty', () => {
  assert.deepEqual(tagSlug('é'), { ok: false, error: 'too_short' })
  assert.deepEqual(tagSlug('a'.repeat(41)), { ok: false, error: 'too_long' })
  assert.equal(tagSlug('a'.repeat(40)).ok, true)
  assert.deepEqual(tagSlug('--'), { ok: false, error: 'invalid' })
  assert.deepEqual(tagSlug(''), { ok: false, error: 'invalid' })
})

void test('validateAuthorTags needs 1 to 5 distinct slugs', () => {
  assert.deepEqual(validateAuthorTags([]), { ok: false, error: 'too_few' })
  assert.deepEqual(validateAuthorTags(['a', 'b', 'c', 'd', 'e', 'f'].map((s) => s + s)), {
    ok: false,
    error: 'too_many',
  })
  assert.deepEqual(validateAuthorTags(['A', 'a']), { ok: false, error: 'too_short' })
  assert.deepEqual(validateAuthorTags(['Kanji', 'kanji ']), { ok: true, value: ['kanji'] })
  assert.deepEqual(validateAuthorTags(['kanji', 'é']), { ok: false, error: 'too_short' })
})

void test('proposalOutcome shows at 3 proposers and waits below', () => {
  assert.equal(proposalOutcome({ ...base, proposers: 2 }), 'wait')
  assert.equal(proposalOutcome(base), 'show')
})

void test('proposalOutcome refuses blocked and banned, waits at the cap, keeps shown tags', () => {
  assert.equal(proposalOutcome({ ...base, blocked: true }), 'refuse')
  assert.equal(proposalOutcome({ ...base, banned: true }), 'refuse')
  assert.equal(proposalOutcome({ ...base, shownCount: 10 }), 'wait')
  assert.equal(proposalOutcome({ ...base, shownCount: 10, alreadyShown: true }), 'show')
})

void test('boundaries: 9 shown tags leave room, 5 distinct author tags pass', () => {
  assert.equal(proposalOutcome({ ...base, shownCount: 9 }), 'show')
  const five = ['aa', 'bb', 'cc', 'dd', 'ee']
  assert.deepEqual(validateAuthorTags(five), { ok: true, value: five })
})
