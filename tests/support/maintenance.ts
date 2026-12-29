import type { Locale } from '../../src/core/i18n/locales'
import { SITE_SETTINGS_TTL_MS } from '../../src/core/http/site-settings-cache'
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

/**
 * Waits until the server shows the maintenance box a test just changed outside it (a SQL UPDATE,
 * or payload.updateGlobal from the test's own process): the server keeps its reading of the
 * settings up to SITE_SETTINGS_TTL_MS (src/core/http/site-settings-cache.ts), so a page asked at
 * once may still answer with the old box (28 December 2026). At most the cache and a margin; the
 * test's own assertion says what it finds.
 */
export async function untilServerReads(origin: string, maintenance: boolean, path = '/fr') {
  const until = Date.now() + SITE_SETTINGS_TTL_MS + 2_000
  const page = async () => isMaintenancePage(await (await fetch(`${origin}${path}`)).text())
  while ((await page()) !== maintenance && Date.now() < until)
    await new Promise((resolve) => setTimeout(resolve, 250))
}
