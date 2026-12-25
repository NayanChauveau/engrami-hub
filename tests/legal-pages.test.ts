import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LegalPages, termsVersionAt } from '../src/core/payload/globals/LegalPages'

void test('the terms version is the Paris date and time of the change', () => {
  assert.equal(termsVersionAt(new Date('2026-11-26T13:05:00Z')), '2026-11-26 14:05')
  assert.equal(termsVersionAt(new Date('2026-07-01T22:30:00Z')), '2026-07-02 00:30')
})

void test('changed terms get a new version by themselves; unchanged ones and set versions stay', () => {
  const hook = LegalPages.hooks?.beforeChange?.[0]
  assert.ok(hook)
  const save = (terms: object, before: object) =>
    (
      hook({
        data: { terms },
        originalDoc: { terms: before },
        req: { user: { id: 1 } },
      } as never) as {
        terms: { version: string }
      }
    ).terms.version
  const before = { title: 'CGV', body: { root: 'a' }, version: 'v1' }
  assert.match(save({ ...before, body: { root: 'b' } }, before), /^\d{4}-\d\d-\d\d \d\d:\d\d$/)
  assert.match(save({ ...before, title: 'Conditions' }, before), /^\d{4}-\d\d-\d\d/)
  assert.equal(save({ ...before }, before), 'v1')
  assert.equal(save({ ...before, body: { root: 'b' }, version: 'migration' }, before), 'migration')
  // A migration or a script (no signed-in user) keeps the version it writes.
  const unsigned = hook({
    data: { terms: { ...before, body: { root: 'c' } } },
    originalDoc: { terms: before },
    req: {},
  } as never) as { terms: { version: string } }
  assert.equal(unsigned.terms.version, 'v1')
  const version = LegalPages.fields
    .flatMap((field) => ('fields' in field ? field.fields : []))
    .find((field) => 'name' in field && field.name === 'version')
  assert.equal((version as { admin?: { readOnly?: boolean } }).admin?.readOnly, true)
})
