import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { z } from 'zod'
import { cleanText, MAX_RATING_TEXT } from '../src/modules/decks/application/ratings'
import { deviceCodeSchema, handleSchema } from '../src/modules/decks/ui/account-forms'
import {
  answerSchema,
  ratingSchema,
  refusalOf,
  reportSchema,
} from '../src/modules/decks/ui/rating-forms'

// The schemas each form shares with its server action (or page): what the browser refuses, the
// server refuses with the same code, and what they accept the use cases accept too.

const refusal = (schema: z.ZodType, input: unknown) => {
  const parsed = schema.safeParse(input)
  return parsed.success ? null : refusalOf(parsed.error)
}

void test('rating schema: 1 to 5 whole stars, a comment at most 1000 characters once cleaned', () => {
  assert.equal(refusal(ratingSchema, { stars: 4, body: '' }), null)
  for (const stars of [0, 6, 2.5, '4', null])
    assert.equal(refusal(ratingSchema, { stars, body: '' }), 'invalid_rating', String(stars))
  assert.equal(
    refusal(ratingSchema, { stars: 4, body: 'x'.repeat(MAX_RATING_TEXT + 1) }),
    'too_long',
  )
  // The limit is the stored text's: surrounding spaces do not count, as in the use case.
  const padded = `  ${'x'.repeat(MAX_RATING_TEXT)}  `
  assert.equal(cleanText(padded).length, MAX_RATING_TEXT)
  assert.equal(refusal(ratingSchema, { stars: 4, body: padded }), null)
})

void test('answer schema: some text, at most 1000 characters', () => {
  assert.equal(refusal(answerSchema, { text: 'Merci' }), null)
  assert.equal(refusal(answerSchema, { text: ' \n ' }), 'empty_answer')
  assert.equal(refusal(answerSchema, { text: 'x'.repeat(1001) }), 'too_long')
})

void test('report schema: one of the reasons, a note at most 500 characters', () => {
  assert.equal(refusal(reportSchema, { reason: 'spam', note: '' }), null)
  assert.equal(refusal(reportSchema, { reason: 'boring', note: '' }), 'invalid_reason')
  assert.equal(refusal(reportSchema, { reason: 'other', note: 'x'.repeat(501) }), 'too_long')
})

void test('handle schema: the domain rule, reserved names apart', () => {
  const code = (handle: unknown) => {
    const parsed = handleSchema.safeParse({ handle })
    return parsed.success ? null : parsed.error.issues[0]?.message
  }
  assert.equal(code('alice'), null)
  assert.equal(code('  Alice  '), null, 'spaces and capitals forgiven, as by validateHandle')
  assert.equal(code('A!'), 'invalid_handle')
  assert.equal(code('ab'), 'invalid_handle')
  assert.equal(code('a--b'), 'invalid_handle')
  assert.equal(code('admin'), 'reserved_handle')
  assert.notEqual(code(42), null, 'anything but a string is refused')
})

void test('device code schema: 8 letters and digits of the alphabet, dash and spaces forgiven', () => {
  const valid = (code: unknown) => deviceCodeSchema.safeParse({ code }).success
  assert.equal(valid('KQRD-T422'), true)
  assert.equal(valid('kqrd t422'), true)
  assert.equal(valid('ABC'), false)
  assert.equal(valid('KQRD-T42O'), false, 'O is not in the alphabet')
  assert.equal(valid(`KQRD-T422${' '.repeat(40)}`), false, 'at most 40 characters')
  assert.equal(valid(undefined), false)
})
