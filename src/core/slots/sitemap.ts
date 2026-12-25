import type { Locale } from '@/core/i18n/locales'

/**
 * Default of the `@slot/sitemap` slot: the site's own public pages in the sitemap, each with its
 * address in every language. The starter has one, the home. A site with other pages (several
 * homes, a gallery) lists them in src/site/slots/sitemap.ts, exporting `sitePages`; the legal pages
 * and the core's public pages are added by src/app/sitemap.ts.
 */
export const sitePages: readonly Record<Locale, string>[] = [{ fr: '/fr', en: '/en' }]
