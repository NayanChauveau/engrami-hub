import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  formatBoolean,
  formatDateTime,
  formatDay,
  formatDecimal,
  formatEuros,
  formatInstantDay,
} from '@/core/admin/format'
import { priceStyle } from '@/core/prices'

void test('formatDay shows a calendar day in French without any time-zone shift', () => {
  assert.equal(formatDay('2026-12-15'), '15 déc. 2026')
  // DST change day in France: still the same day.
  assert.equal(formatDay('2026-03-29'), '29 mars 2026')
  assert.equal(formatDay('2026-12-15T00:00:00.000Z'), '15 déc. 2026')
  assert.equal(formatDay(''), '—')
  assert.equal(formatDay(null), '—')
  assert.equal(formatDay('not a date'), '—')
})

void test('formatDateTime shows Paris time in French', () => {
  assert.equal(formatDateTime('2026-11-25T09:42:00.000Z'), '25 nov. 2026, 10:42')
  // Summer time (UTC+2).
  assert.equal(formatDateTime('2026-07-14T21:05:00.000Z'), '14 juil. 2026, 23:05')
  assert.equal(formatDateTime(undefined), '—')
  assert.equal(formatDateTime('nope'), '—')
})

void test('formatDecimal uses the French decimal comma', () => {
  assert.equal(formatDecimal(12.5), '12,5')
  assert.equal(formatDecimal(3), '3')
  assert.equal(formatDecimal('7.25'), '7,25')
  assert.equal(formatDecimal(null), '—')
  assert.equal(formatDecimal('abc'), '—')
})

void test('formatBoolean says Oui or Non', () => {
  assert.equal(formatBoolean(true), 'Oui')
  assert.equal(formatBoolean(false), 'Non')
  assert.equal(formatBoolean(undefined), 'Non')
})

void test('the admin date format is French', async () => {
  const { builtConfig } = await import('./support/admin-menu')
  const config = await builtConfig([])
  assert.equal(config.admin.dateFormat, 'd MMM yyyy, HH:mm')
})

void test('formatInstantDay shows the Paris calendar day of an instant', () => {
  assert.equal(formatInstantDay('2026-11-25T09:42:00.000Z'), '25 nov. 2026')
  // 23:30 UTC on the 25th is already the 26th in Paris.
  assert.equal(formatInstantDay('2026-11-25T23:30:00.000Z'), '26 nov. 2026')
  assert.equal(formatInstantDay(''), '—')
  assert.equal(formatInstantDay('nope'), '—')
})

void test('formatEuros shows cents as euros, in French, as the site writes prices', () => {
  // Intl separates thousands and the sign with narrow no-break spaces.
  const plain = (text: string) => text.replace(/[\u202f\u00a0]/g, ' ')
  // The site's style (prices.style): intl by default, cents only when there are some in plain.
  const written = (intl: string, plainStyle: string) => (priceStyle === 'plain' ? plainStyle : intl)
  assert.equal(plain(formatEuros(125000)), written('1 250,00 €', '1 250 €'))
  assert.equal(plain(formatEuros(-4500)), written('-45,00 €', '-45 €'))
  assert.equal(plain(formatEuros('99')), '0,99 €')
  assert.equal(formatEuros(null), '—')
  assert.equal(formatEuros(12.5), '—')
})
