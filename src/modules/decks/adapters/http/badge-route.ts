import { getPayload } from 'payload'
import { logger } from '@/core/logger'
import { deckBadge } from '../../application/badge'
import { badgeSvg, parseBadgeSegments, type BadgeState } from '../../domain/badge'
import { payloadCatalogueStore } from '../payload/catalogue-store'

/**
 * How long a badge may be kept. GitHub relays README images through its camo proxy, which keeps
 * them as long as this says: a published deck's count may be an hour old, a neutral badge only
 * five minutes (a deck just approved soon shows its own), and a failure's a minute.
 */
export const BADGE_CACHE = {
  deck: 'public, max-age=3600, stale-while-revalidate=86400',
  neutral: 'public, max-age=300',
  failed: 'public, max-age=60',
} as const

const svg = (state: BadgeState, cache: string) =>
  new Response(badgeSvg(state), {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff',
    },
  })

/**
 * `GET /badge/<handle>/<deck-id>.svg`: the « Follow on Engrami » badge of a deck, public. Always
 * an image (200): an unknown, pending or hidden deck, a malformed address, the maintenance and a
 * failure all draw the neutral badge, so a README never shows a broken image. Isolated lookup
 * and maintenance keep the tests off PostgreSQL.
 */
export function createBadgeRoute(deps: {
  /** The site's maintenance keeps this request's visitor out. */
  blocked: (request: Request) => Promise<boolean>
  lookup: (handle: string, deckId: string) => Promise<BadgeState>
  /** A failure, reported with its cause (never in the answer). */
  onError: (error: unknown) => void
}) {
  return async function badge(
    request: Request,
    context: { params: Promise<{ handle: string; deck: string }> },
  ): Promise<Response> {
    try {
      if (await deps.blocked(request)) return svg({ kind: 'neutral' }, BADGE_CACHE.failed)
      const { handle, deck } = await context.params
      const target = parseBadgeSegments(handle, deck)
      const state = target ? await deps.lookup(target.handle, target.deckId) : null
      return state?.kind === 'deck'
        ? svg(state, BADGE_CACHE.deck)
        : svg({ kind: 'neutral' }, BADGE_CACHE.neutral)
    } catch (error) {
      deps.onError(error)
      return svg({ kind: 'neutral' }, BADGE_CACHE.failed)
    }
  }
}

export const badgeRoute = createBadgeRoute({
  // Imported when asked: the maintenance module reads the site's configuration.
  blocked: async (request) =>
    (await (await import('@/core/http/maintenance')).maintenanceState(request.headers, request.url))
      .visitorBlocked,
  lookup: async (handle, deckId) => {
    const { default: config } = await import('@payload-config')
    return deckBadge(payloadCatalogueStore(await getPayload({ config })), handle, deckId)
  },
  onError: (err) => {
    logger.error({ err }, 'deck_badge_failed')
  },
})
