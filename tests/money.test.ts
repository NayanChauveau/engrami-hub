// One way to write an amount (src/core/domain/money.ts), the site's style chosen by
// `prices.style` of site.config.json: `intl` by default, which keeps every site as it was.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { formatMoney } from '../src/core/domain/money'
import { parseSite } from '../src/core/site'

// Amounts around every edge: zero, cents, thousands, millions, negatives, and a spread between.
const samples = [
  0,
  1,
  5,
  99,
  100,
  101,
  999,
  1000,
  99999,
  100000,
  123456,
  187000,
  999999,
  100000000,
  123456789,
  ...Array.from({ length: 200 }, (_, index) => (index * 7919 * 104729) % 1_000_000_000),
].flatMap((cents) => [cents, -cents])

void test('by default an amount is what Intl writes, as before the style', () => {
  for (const [locale, intl] of [
    ['fr', 'fr-FR'],
    ['en', 'en-GB'],
  ] as const) {
    const before = new Intl.NumberFormat(intl, { style: 'currency', currency: 'EUR' })
    for (const cents of samples) {
      assert.equal(formatMoney(cents, locale), before.format(cents / 100))
      assert.equal(formatMoney(cents, locale, { style: 'intl' }), before.format(cents / 100))
    }
  }
})

void test('plain: a no-break space, never a narrow one, and cents only when there are some', () => {
  const plain = { style: 'plain' } as const
  assert.equal(formatMoney(187000, 'fr', plain), '1 870 €')
  assert.equal(formatMoney(65050, 'fr', plain), '650,50 €')
  assert.equal(formatMoney(5, 'fr', plain), '0,05 €')
  assert.equal(formatMoney(-4500, 'fr', plain), '-45 €')
  assert.equal(formatMoney(187000, 'en', plain), '€1,870')
  assert.equal(formatMoney(65050, 'en', plain), '€650.50')
  assert.equal(formatMoney(123456789, 'en', plain), '€1,234,567.89')
  for (const locale of ['fr', 'en'])
    for (const cents of samples) {
      const text = formatMoney(cents, locale, plain)
      assert.ok(!text.includes('\u202f'), text)
      assert.equal(cents % 100 !== 0, /[,.]\d\d(\u00a0€)?$/.test(text), text)
    }
})

void test('another currency than the euro is always written by Intl', () => {
  const dollars = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'USD' })
  assert.equal(formatMoney(1250, 'fr', { style: 'plain', currency: 'USD' }), dollars.format(12.5))
})

void test('prices.style is optional, intl or plain, nothing else', () => {
  const raw = JSON.parse(readFileSync('site.config.json', 'utf8')) as Record<string, unknown>
  const { prices: _ignored, ...withoutPrices } = raw
  assert.equal(parseSite(withoutPrices).prices, undefined)
  assert.deepEqual(parseSite({ ...raw, prices: { style: 'plain' } }).prices, { style: 'plain' })
  assert.throws(() => parseSite({ ...raw, prices: { style: 'compact' } }), /prices/)
})
