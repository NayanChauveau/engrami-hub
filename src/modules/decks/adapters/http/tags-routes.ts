import { getPayload } from 'payload'
import { requestIdentity } from '@/core/http/request-guards'
import { tags } from '../../composition'
import { windowRateLimiter } from './rate-limit'

/** Suggestion requests per address: a typist sends one per pause, 60 a minute is plenty. */
export const TAG_SEARCH_RATE = { limit: 60, windowMs: 60_000 }
/** At most this many suggestions per answer. */
const SUGGESTIONS = 10
/** A slug has at most 40 characters: a longer prefix matches nothing. */
const MAX_PREFIX = 40

const always = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }
const json = (body: unknown, status: number, cache: string, extra: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...always, 'Cache-Control': cache, ...extra } })

/**
 * `GET /api/tags/suggest?q=<prefix>`: the tag field's suggestions (TagInput), public: the existing tags
 * (neither merged nor banned) whose slug starts like what is typed, `{ tags: [{ slug, label }] }`,
 * cached a minute. Limited per address (429 with Retry-After); nothing is read while visitors are
 * kept out (503). Not `/api/tags` itself: that is the `tags` collection's REST address (Payload's,
 * which the administration's relationship fields read). Isolated clock and service keep the tests
 * off PostgreSQL.
 */
export function createTagsRoutes(deps: {
  clock: () => number
  /** The site's maintenance keeps this request's visitor out. */
  blocked: (request: Request) => Promise<boolean>
  suggest: (prefix: string, limit: number) => Promise<{ slug: string; label: string }[]>
}) {
  const limit = windowRateLimiter({ ...TAG_SEARCH_RATE, clock: deps.clock })
  async function searchTags(request: Request): Promise<Response> {
    try {
      if (await deps.blocked(request)) return json({ error: 'maintenance' }, 503, 'no-store')
      const retry = limit(requestIdentity(request))
      if (retry !== null)
        return json({ error: 'slow_down' }, 429, 'no-store', { 'Retry-After': String(retry) })
      const prefix = (new URL(request.url).searchParams.get('q') ?? '').trim()
      const found =
        prefix && prefix.length <= MAX_PREFIX ? await deps.suggest(prefix, SUGGESTIONS) : []
      return json(
        { tags: found.map(({ slug, label }) => ({ slug, label })) },
        200,
        'public, max-age=60',
      )
    } catch {
      // Not logged with the request: the prefix is whatever a visitor typed.
      return json({ error: 'server_error' }, 500, 'no-store')
    }
  }
  return { searchTags, limit }
}

const routes = createTagsRoutes({
  clock: Date.now,
  // Imported when asked: the maintenance module reads the site's configuration. A route handler
  // gives its own address (the proxy does not run on /api).
  blocked: async (request) =>
    (await (await import('@/core/http/maintenance')).maintenanceState(request.headers, request.url))
      .visitorBlocked,
  suggest: async (prefix, limit) => {
    const { default: config } = await import('@payload-config')
    return tags(await getPayload({ config })).suggest(prefix, limit)
  },
})
export const { searchTags } = routes
