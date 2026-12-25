/**
 * The one way the kit writes an amount a person reads (order emails, order tracking, the
 * administration). Amounts stay in cents everywhere else.
 *
 * Two styles, chosen by the site (`prices.style` of site.config.json):
 * - `intl` (absent: every site so far): what Intl writes, « 1 250,00 € » (en: « €1,250.00 »);
 * - `plain`: thousands by a no-break space (U+00A0), never Intl's narrow one (U+202F) that many
 *   fonts lack and show as nothing (« 1250 € »), and cents only when there are some:
 *   « 1 250 € », « 650,50 € » (en: « €1,250 », « €650.50 »). A site with an app writes its prices
 *   the same way there.
 * A currency other than the euro is always written by Intl.
 */
export type PriceStyle = 'intl' | 'plain'

const grouped = (whole: number, separator: string) =>
  String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, separator)

function plainEuros(cents: number, locale: string): string {
  const sign = cents < 0 ? '-' : ''
  const absolute = Math.abs(cents)
  const whole = Math.floor(absolute / 100)
  const rest = absolute % 100
  const decimals = rest === 0 ? '' : String(rest).padStart(2, '0')
  if (locale === 'fr') return `${sign}${grouped(whole, ' ')}${decimals ? `,${decimals}` : ''} €`
  return `${sign}€${grouped(whole, ',')}${decimals ? `.${decimals}` : ''}`
}

/** An amount in cents, as `locale` (`fr`, else British English) reads it. */
export function formatMoney(
  cents: number,
  locale: string,
  options: { currency?: string; style?: PriceStyle } = {},
): string {
  const currency = options.currency ?? 'EUR'
  if (options.style === 'plain' && currency === 'EUR' && Number.isInteger(cents))
    return plainEuros(cents, locale)
  return new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    style: 'currency',
    currency,
  }).format(cents / 100)
}
