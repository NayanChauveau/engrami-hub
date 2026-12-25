import type { MetadataRoute } from 'next'
import { legalPageKeys, legalPath } from '@/core/i18n/legal'
import { publicIndexing, siteURL } from '@/core/http/seo'
import { sitePages } from '@slot/sitemap'
import { modules } from '@/modules'

export const dynamic = 'force-dynamic'

/**
 * Public pages only, each with its French and English versions: the site's own (`@slot/sitemap`,
 * the home by default), the modules' (`publicPages`), then the core's. Empty until indexing is
 * enabled.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  if (!publicIndexing()) return []
  const absolute = (path: string) => new URL(path, siteURL()).toString()
  const pages: Record<'fr' | 'en', string>[] = [
    ...sitePages,
    // The modules' public pages (manifest `publicPages`): the order page with orders, nothing without.
    ...modules.flatMap((entry) => entry.publicPages ?? []),
    ...legalPageKeys.map((key) => ({ fr: legalPath('fr', key), en: legalPath('en', key) })),
  ]
  return pages.flatMap((paths) =>
    (['fr', 'en'] as const).map((locale) => ({
      url: absolute(paths[locale]),
      alternates: {
        languages: {
          fr: absolute(paths.fr),
          en: absolute(paths.en),
          'x-default': absolute(paths.fr),
        },
      },
    })),
  )
}
