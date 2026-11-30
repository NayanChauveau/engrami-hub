import { getPayload } from 'payload'
import type { FollowView } from '../../application/follows'
import { isDeviceToken } from '../../domain/device'
import { devices, follows, sha256Hex } from '../../composition'
import { bearer, body, error, failure, headers, json, limited } from './device-routes'
import { windowRateLimiter } from './rate-limit'

/** Whether an `If-None-Match` header names this ETag (or `*`); weak tags compare equal. */
export function etagMatches(header: string | null, etag: string): boolean {
  if (!header) return false
  return header
    .split(',')
    .map((tag) => tag.trim().replace(/^W\//, ''))
    .some((tag) => tag === '*' || tag === etag)
}

/** One follow as the add-on reads it (snake_case, the date without milliseconds). */
const wire = (follow: FollowView) => ({
  address: follow.address,
  handle: follow.handle,
  deck_id: follow.deckId,
  edition: follow.edition,
  name: follow.name,
  icon: follow.icon,
  state: follow.state,
  followed_at: follow.followedAt.toISOString().replace(/\.\d{3}Z$/, 'Z'),
})

/**
 * `GET` and `DELETE /api/anki/follows` for the add-on, authenticated by a device token (`dda_`,
 * step 1): the account's follows with their revision (ETag, `If-None-Match` → 304), and
 * unfollowing by address (idempotent, 204). Following happens on the site only. 60 requests per
 * minute per token. Isolated clock and service keep the rate-limit tests off PostgreSQL.
 */
export function createFollowsRoutes(deps: {
  clock: () => number
  hash: (value: string) => string
  service: () => Promise<{
    devices: Pick<ReturnType<typeof devices>, 'deviceIdentity'>
    follows: Pick<ReturnType<typeof follows>, 'list' | 'unfollow'>
  }>
}) {
  const tokenLimit = windowRateLimiter({ limit: 60, windowMs: 60_000, clock: deps.clock })
  /** The token's account, or the response refusing it (401, 429). */
  async function account(request: Request) {
    const token = bearer(request)
    if (!isDeviceToken(token)) return { refused: error('invalid_token', 401) }
    const retry = tokenLimit(deps.hash(token))
    if (retry !== null) return { refused: limited(retry) }
    const service = await deps.service()
    const identity = await service.devices.deviceIdentity(token)
    return identity
      ? { customerId: identity.customerId, service }
      : { refused: error('invalid_token', 401) }
  }
  async function listFollows(request: Request): Promise<Response> {
    try {
      const found = await account(request)
      if ('refused' in found) return found.refused
      const { follows: list, revision } = await found.service.follows.list(found.customerId)
      const etag = `"${revision}"`
      if (etagMatches(request.headers.get('if-none-match'), etag))
        return new Response(null, { status: 304, headers: { ...headers, ETag: etag } })
      return json({ follows: list.map(wire), revision }, 200, { ETag: etag })
    } catch (caught) {
      return failure(caught)
    }
  }
  async function deleteFollow(request: Request): Promise<Response> {
    try {
      // Checked before the body is read: a refused token never costs a parse.
      if (!isDeviceToken(bearer(request))) return error('invalid_token', 401)
      const input = await body(request)
      const address = input['address']
      if (typeof address !== 'string' || address === '') return error('invalid_request')
      const found = await account(request)
      if ('refused' in found) return found.refused
      await found.service.follows.unfollow(found.customerId, address)
      return new Response(null, { status: 204, headers })
    } catch (caught) {
      return failure(caught)
    }
  }
  return { listFollows, deleteFollow, limits: { token: tokenLimit } }
}

const routes = createFollowsRoutes({
  clock: Date.now,
  hash: sha256Hex,
  service: async () => {
    const { default: config } = await import('@payload-config')
    const payload = await getPayload({ config })
    return { devices: devices(payload), follows: follows(payload) }
  },
})
export const { listFollows, deleteFollow } = routes
