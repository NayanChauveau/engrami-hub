import type { Locale } from '../../src/core/i18n/locales'
import { siteMessages } from '../../src/site/messages'

/** The text as React writes it into HTML. */
const asHtml = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#x27;')

/**
 * Whether an HTML page is the maintenance page. Every maintenance page shows the site's own message
 * (`maintenanceText` of src/site/messages.ts, the `text` the core's page and a site's
 * `@slot/MaintenancePage` both receive), whatever its title and look: the core's tests look for it.
 */
export const isMaintenancePage = (html: string, locale: Locale = 'fr') =>
  html.includes(asHtml(siteMessages[locale].maintenanceText))
