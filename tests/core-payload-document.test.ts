// The one way to read a field of a Payload document (src/core/payload/document.ts): the adapters of
// the kit and of its sites import it instead of each writing its own get and text.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  asOptionalText,
  asRelationId,
  asText,
  field,
  optionalText,
  relationId,
  text,
} from '../src/core/payload/document'

void test('field: the value of a key of a document, undefined for anything that is not an object', () => {
  assert.equal(field({ title: 'Marée' }, 'title'), 'Marée')
  assert.equal(field({ title: 'Marée' }, 'price'), undefined)
  assert.equal(field(null, 'title'), undefined)
  assert.equal(field(undefined, 'title'), undefined)
  assert.equal(field('texte', 'length'), undefined)
  const nested = { id: 4 }
  assert.equal(field({ artist: nested }, 'artist'), nested)
})

void test('text: a string as it is, a number written out (an id, an amount), nothing else', () => {
  assert.equal(text({ name: 'Léa' }, 'name'), 'Léa')
  assert.equal(text({ id: 42 }, 'id'), '42')
  assert.equal(text({ name: '' }, 'name'), '')
  assert.equal(text({ name: null }, 'name'), '')
  assert.equal(text({}, 'name'), '')
  // A relationship read at depth 1, a flag: never « [object Object] » nor « true ».
  assert.equal(text({ artist: { id: 4 } }, 'artist'), '')
  assert.equal(text({ done: true }, 'done'), '')
  assert.equal(text(null, 'name'), '')
})

void test('optionalText: a string that says something, else null', () => {
  assert.equal(optionalText({ note: 'Merci' }, 'note'), 'Merci')
  assert.equal(optionalText({ note: '' }, 'note'), null)
  assert.equal(optionalText({ note: 12 }, 'note'), null)
  assert.equal(optionalText({}, 'note'), null)
  assert.equal(optionalText(undefined, 'note'), null)
})

void test('asText and asOptionalText: the same on a value already read', () => {
  assert.equal(asText('a'), 'a')
  assert.equal(asText(7), '7')
  assert.equal(asText(undefined), '')
  assert.equal(asText({}), '')
  assert.equal(asOptionalText('a'), 'a')
  assert.equal(asOptionalText(''), null)
  assert.equal(asOptionalText(7), null)
})

void test('relationId: the id of a relationship, read at depth 0 (its id) or deeper (its document)', () => {
  assert.equal(relationId({ artist: 4 }, 'artist'), '4')
  assert.equal(relationId({ artist: 'a1' }, 'artist'), 'a1')
  assert.equal(relationId({ artist: { id: 4, name: 'Léa' } }, 'artist'), '4')
  // Never « null », « undefined » nor « [object Object] » as an id.
  assert.equal(relationId({ artist: null }, 'artist'), null)
  assert.equal(relationId({}, 'artist'), null)
  assert.equal(relationId({ artist: { name: 'Léa' } }, 'artist'), null)
  assert.equal(relationId(undefined, 'artist'), null)
  assert.equal(asRelationId({ id: 'x9' }), 'x9')
  assert.equal(asRelationId(true), null)
})
