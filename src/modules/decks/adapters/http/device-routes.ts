import { getPayload } from 'payload'
import { boundedBody, RequestError, requestIdentity } from '@/core/http/request-guards'
import { cleanDeviceName, isDeviceToken } from '../../domain/device'
import { devices, sha256Hex } from '../../composition'
import { windowRateLimiter } from './rate-limit'

/** The headers of every add-on API response (step 1 and the follows API). */
export const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
}
export const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...headers, ...extra } })
export const error = (code: string, status = 400) => json({ error: code }, status)
/** The token of an `Authorization: Bearer …` header, or ''. */
export const bearer = (request: Request): string =>
  /^Bearer +([^\s]+)\s*$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? ''
export const limited = (retry: number) =>
  json({ error: 'slow_down' }, 429, { 'Retry-After': String(retry) })
/** A JSON object body of at most 4 KiB (`RequestError` or `SyntaxError` otherwise). */
export async function body(request: Request): Promise<Record<string, unknown>> {
  const parsed: unknown = JSON.parse((await boundedBody(request, 4096)).toString('utf8'))
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    throw new RequestError('invalid_request')
  return parsed as Record<string, unknown>
}
// Do not log exceptions here: a transport or parser error can contain caller-supplied secrets.
export const failure = (caught: unknown) =>
  caught instanceof RequestError || caught instanceof SyntaxError
    ? error('invalid_request')
    : error('server_error', 500)

/** Isolated clock, service and limiter maps keep rate-limit tests independent of PostgreSQL. */
export function createDeviceRoutes(deps: {
  clock: () => number
  hash: (value: string) => string
  service: () => Promise<{ api: ReturnType<typeof devices>; origin: string }>
}) {
  const startLimit = windowRateLimiter({ limit: 10, windowMs: 600_000, clock: deps.clock })
  const pollLimit = windowRateLimiter({ limit: 240, windowMs: 600_000, clock: deps.clock })
  const tokenLimit = windowRateLimiter({ limit: 60, windowMs: 60_000, clock: deps.clock })
  async function startDevice(request: Request): Promise<Response> {
    try {
      const input = await body(request)
      const name = cleanDeviceName(input['device_name'])
      if (!name) return error('invalid_request')
      const retry = startLimit(requestIdentity(request))
      if (retry !== null) return limited(retry)
      const { api, origin } = await deps.service()
      const result = await api.startDeviceAuthorization({ deviceName: name })
      const locale = /^en/i.test(request.headers.get('accept-language') ?? '') ? 'en' : 'fr'
      const uri = `${origin.replace(/\/$/, '')}/${locale}/anki/autoriser`
      return json({
        device_code: result.deviceCode,
        user_code: result.userCode,
        verification_uri: uri,
        verification_uri_complete: `${uri}?code=${result.userCode}`,
        expires_in: result.expiresIn,
        interval: result.interval,
      })
    } catch (caught) {
      return failure(caught)
    }
  }
  async function pollToken(request: Request): Promise<Response> {
    try {
      const input = await body(request)
      const code = input['device_code']
      if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(code))
        return error('invalid_request')
      const retry = pollLimit(deps.hash(code))
      if (retry !== null) return limited(retry)
      const result = await (await deps.service()).api.pollDeviceToken({ deviceCode: code })
      if (result.status === 'token')
        return json({ access_token: result.token, token_type: 'Bearer', name: result.name })
      const errors = {
        pending: 'authorization_pending',
        slow_down: 'slow_down',
        denied: 'access_denied',
        expired: 'expired_token',
      }
      return error(errors[result.status])
    } catch (caught) {
      return failure(caught)
    }
  }
  async function deviceMe(request: Request): Promise<Response> {
    try {
      const token = bearer(request)
      if (!isDeviceToken(token)) return error('invalid_token', 401)
      const retry = tokenLimit(deps.hash(token))
      if (retry !== null) return limited(retry)
      const identity = await (await deps.service()).api.deviceIdentity(token)
      return identity ? json({ name: identity.name }) : error('invalid_token', 401)
    } catch (caught) {
      return failure(caught)
    }
  }
  async function revokeDevice(request: Request): Promise<Response> {
    try {
      if (request.body) await boundedBody(request, 4096)
      const token = bearer(request)
      if (!isDeviceToken(token)) return error('invalid_token', 401)
      const retry = tokenLimit(deps.hash(token))
      if (retry !== null) return limited(retry)
      const revoked = await (await deps.service()).api.revokeDeviceToken(token)
      return revoked ? new Response(null, { status: 204, headers }) : error('invalid_token', 401)
    } catch (caught) {
      return failure(caught)
    }
  }

  return {
    startDevice,
    pollToken,
    deviceMe,
    revokeDevice,
    limits: { start: startLimit, poll: pollLimit, token: tokenLimit },
  }
}

const routes = createDeviceRoutes({
  clock: Date.now,
  hash: sha256Hex,
  service: async () => {
    const { default: config } = await import('@payload-config')
    const payload = await getPayload({ config })
    return { api: devices(payload), origin: payload.config.serverURL }
  },
})
export const { startDevice, pollToken, deviceMe, revokeDevice } = routes
