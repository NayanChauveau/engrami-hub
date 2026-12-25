import { formatMoney, type PriceStyle } from '@/core/domain/money'
import { site } from '@/core/site'

/** The site's way of writing amounts (`prices.style` of site.config.json); absent: `intl`. */
export const priceStyle: PriceStyle = site.prices?.style ?? 'intl'

/** An amount in cents as the site writes it, for a page or the administration. */
export function sitePrice(cents: number, locale: string, currency?: string): string {
  return formatMoney(cents, locale, { style: priceStyle, ...(currency ? { currency } : {}) })
}
