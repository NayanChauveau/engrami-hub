import type { Locale } from '@/core/i18n/locales'
import { guidePath, guideSlugs } from '@/core/i18n/guide'

/**
 * Engrami's own public pages in the sitemap (`@slot/sitemap`, src/app/sitemap.ts adds the legal
 * pages): the home, the deck catalogue, then the author guide (src/site/guide), its home and each
 * page.
 */
export const sitePages: readonly Record<Locale, string>[] = [
  { fr: '/fr', en: '/en' },
  { fr: '/fr/decks', en: '/en/decks' },
  { fr: guidePath('fr'), en: guidePath('en') },
  ...guideSlugs.map((slug) => ({ fr: guidePath('fr', slug.fr), en: guidePath('en', slug.en) })),
]
