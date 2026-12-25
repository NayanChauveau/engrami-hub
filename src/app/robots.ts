import type { MetadataRoute } from 'next'
import { publicIndexing, siteURL } from '@/core/http/seo'
import { site } from '@/core/site'
import { modules } from '@/modules'

// Read at request time: indexing is switched by the deployment, not by a rebuild.
export const dynamic = 'force-dynamic'

export default function robots(): MetadataRoute.Robots {
  if (!publicIndexing()) return { rules: { userAgent: '*', disallow: '/' } }
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      // The kit's, then the modules' private pages (manifest privatePaths), then the site's own
      // (site.config.json robots.disallow).
      disallow: [
        '/admin',
        '/api/',
        ...modules.flatMap((entry) => entry.privatePaths ?? []),
        ...(site.robots?.disallow ?? []),
      ],
    },
    sitemap: new URL('/sitemap.xml', siteURL()).toString(),
  }
}
