import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Field, NumberField, PayloadRequest, RelationshipField } from 'payload'
import { RatingReports } from '../src/modules/decks/adapters/payload/RatingReports'
import { DeckStats } from '../src/modules/decks/adapters/payload/DeckStats'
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

void test('deck-stats: administrators read; nobody creates, updates or deletes through Payload', async () => {
  const as = (user: unknown) => ({ req: { user } as PayloadRequest })
  const read = DeckStats.access?.read
  assert.ok(read)
  assert.equal(await read(as({ collection: 'users', role: 'admin' })), true)
  assert.equal(await read(as({ collection: 'users', role: 'editor' })), false)
  assert.equal(await read(as({ collection: 'customers', id: 1, role: 'admin' })), false)
  assert.equal(await read(as(null)), false)
  for (const operation of ['create', 'update', 'delete'] as const) {
    const access = DeckStats.access?.[operation]
    assert.ok(access, operation)
    for (const user of [{ collection: 'users', role: 'admin' }, { collection: 'customers' }, null])
      assert.equal(
        await access(as(user) as Parameters<typeof access>[0]),
        false,
        `${operation} ${JSON.stringify(user)}`,
      )
  }
})
