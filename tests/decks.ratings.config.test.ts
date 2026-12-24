import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Field, NumberField, RelationshipField } from 'payload'
import { RatingReports } from '../src/modules/decks/adapters/payload/RatingReports'
import { Ratings } from '../src/modules/decks/adapters/payload/Ratings'

// The customers collection is titled by email: the admin forms must not show the person field.
void test('ratings and reports: the person relationship is hidden from the admin forms', () => {
  for (const collection of [Ratings, RatingReports]) {
    const person = collection.fields.find(
      (field: Field): field is RelationshipField =>
        field.type === 'relationship' && field.name === 'person',
    )
    assert.ok(person, collection.slug)
    assert.equal(person.admin?.hidden, true, collection.slug)
  }
})

void test('ratings: the stars field accepts only an integer from 1 to 5', () => {
  const stars = Ratings.fields.find(
    (field: Field): field is NumberField => field.type === 'number' && field.name === 'stars',
  )
  assert.ok(stars?.validate)
  const validate = stars.validate as (value: unknown) => unknown
  for (const value of [1, 2, 3, 4, 5]) assert.equal(validate(value), true, String(value))
  for (const value of [0, 6, -1, 2.5, 100, null, undefined, NaN])
    assert.equal(typeof validate(value), 'string', String(value))
})
