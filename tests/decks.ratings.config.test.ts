import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Field, RelationshipField } from 'payload'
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
