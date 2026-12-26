import { getPayload } from 'payload'
import { publicIndexing, siteURL } from '@/core/http/seo'
import { logger } from '@/core/logger'
import { sitemapService, type SitemapEntry } from '../../application/sitemap'
import { deckPagePath, tagPath } from '../../paths'
import { payloadSitemapSource } from '../payload/sitemap-source'

const LOCALES = ['fr', 'en'] as const

const escapeXml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

const xml = (body: string, status = 200) =>
  new Response(`<?xml version="1.0" encoding="UTF-8"?>\n${body}\n`, {
    status,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  })

const addressesOf = (entry: SitemapEntry): Record<(typeof LOCALES)[number], string> => {
  const path = (locale: (typeof LOCALES)[number]) =>
    entry.kind === 'deck'
      ? deckPagePath(locale, entry.handle, entry.deckId)
      : tagPath(locale, entry.slug)
  return { fr: path('fr'), en: path('en') }
}

/**
 * `GET /decks-sitemap.xml` (the index) and `GET /decks-sitemap/<page>` (one file of at most
 * 50,000 addresses): the approved decks' pages and the tags' pages with a deck, each in French and
 * English with its hreflang links. Nothing is listed while indexing is off (the index is empty, a
 * page is 404), like the kit's sitemap. Isolated service and origin keep the tests off PostgreSQL.
 */
export function createSitemapRoutes(deps: {
  indexing: () => boolean
  origin: () => URL
  /** A failure, reported with its cause (never in the answer). */
  onError: (error: unknown) => void
  service: () => Promise<Pick<ReturnType<typeof sitemapService>, 'pageCount' | 'page'>>
}) {
  const absolute = (path: string) => new URL(path, deps.origin()).toString()

  async function index(): Promise<Response> {
    try {
      const pages = deps.indexing() ? await (await deps.service()).pageCount() : 0
      const items = Array.from(
        { length: pages },
        (_, n) => `<sitemap><loc>${escapeXml(absolute(`/decks-sitemap/${n + 1}`))}</loc></sitemap>`,
      )
      return xml(
        `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${items.join('')}</sitemapindex>`,
      )
    } catch (error) {
      deps.onError(error)
      return new Response(null, { status: 500, headers: { 'Cache-Control': 'no-store' } })
    }
  }

  async function page(_request: Request, context: { params: Promise<{ page: string }> }) {
    try {
      const { page: raw } = await context.params
      // The header tells our 404 from a route that does not exist (Next's own).
      const notFound = (why: string) =>
        new Response(null, {
          status: 404,
          headers: { 'Cache-Control': 'no-store', 'X-Decks-Sitemap': why },
        })
      if (!deps.indexing()) return notFound('indexing-off')
      if (!/^[1-9][0-9]{0,6}$/.test(raw)) return notFound('no-such-page')
      const entries = await (await deps.service()).page(Number(raw))
      if (!entries) return notFound('no-such-page')
      const urls = entries.flatMap((entry) => {
        const paths = addressesOf(entry)
        const links = [
          ...LOCALES.map(
            (locale) =>
              `<xhtml:link rel="alternate" hreflang="${locale}" href="${escapeXml(absolute(paths[locale]))}"/>`,
          ),
          `<xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(absolute(paths.fr))}"/>`,
        ].join('')
        const lastmod =
          entry.kind === 'deck' ? `<lastmod>${entry.updatedAt.toISOString()}</lastmod>` : ''
        return LOCALES.map(
          (locale) =>
            `<url><loc>${escapeXml(absolute(paths[locale]))}</loc>${lastmod}${links}</url>`,
        )
      })
      return xml(
        `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${urls.join('')}</urlset>`,
      )
    } catch (error) {
      deps.onError(error)
      return new Response(null, { status: 500, headers: { 'Cache-Control': 'no-store' } })
    }
  }

  return { index, page }
}

const routes = createSitemapRoutes({
  // Read at request time: indexing is switched by the deployment, not by a rebuild.
  indexing: publicIndexing,
  onError: (err) => {
    logger.error({ err }, 'decks_sitemap_failed')
  },
  origin: siteURL,
  service: async () => {
    const { default: config } = await import('@payload-config')
    return sitemapService(payloadSitemapSource(await getPayload({ config })))
  },
})

export const { index: sitemapIndex, page: sitemapPage } = routes
