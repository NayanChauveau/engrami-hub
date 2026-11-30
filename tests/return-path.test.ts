import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isSafeReturn } from '../src/modules/accounts/ui/return-path'
void test('return paths stay on the same site and in the requested locale', () => {
  assert.equal(isSafeReturn('/fr/anki/autoriser?code=KQRD-T422', 'fr'), true)
  for (const value of [
    'https://evil.test',
    '//evil.test',
    '/\\evil',
    'javascript:alert(1)',
    '/en/anki/autoriser',
    '/fr/' + 'x'.repeat(300),
    '/fr/../en/a',
    '/fr/%5cevil',
    '/fr/%0d%0aLocation:evil',
    '/fr//evil',
    '/fr/%252f%252fevil',
  ])
    assert.equal(isSafeReturn(value, 'fr'), false)
})
