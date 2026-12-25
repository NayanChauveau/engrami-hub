import assert from 'node:assert/strict'
import test from 'node:test'
import { missingTranslations, translationFields } from '../src/core/i18n/translation-status'

void test('optional fields never count as missing', () => {
  assert.deepEqual(missingTranslations('site-settings', {}), [])
  assert.deepEqual(missingTranslations('site-content', {}), ['Titre', 'Présentation'])
})

void test('an empty product-like entity lists only its required labels', () => {
  const required = translationFields['site-content']
    .filter((field) => !('optional' in field))
    .map((field) => field.label)
  assert.deepEqual(required, ['Titre', 'Présentation'])
})

void test('every « facultatif » label is flagged optional', () => {
  for (const fields of Object.values(translationFields))
    for (const field of fields as readonly { label: string; optional?: true }[])
      assert.equal(field.label.includes('facultati'), field.optional === true)
})

void test('missing data never throws', () => {
  assert.deepEqual(missingTranslations('media', null as unknown as Record<string, unknown>), [
    'Texte alternatif',
  ])
  assert.equal(missingTranslations('legal-pages', {}).length, 6)
  assert.deepEqual(missingTranslations('media', { alt: 'Photo' }), [])
})
