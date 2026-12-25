import { sign } from 'node:crypto'
import type { RealtimeConfig } from './config'
import { personalChannel } from './channel'

/** A connection token lives 10 minutes; the app's client asks for a new one before it ends. */
export const TOKEN_SECONDS = 10 * 60

const base64url = (value: Buffer | string) => Buffer.from(value).toString('base64url')

/**
 * The one token of the realtime server: a connection token for `accountId`, ES256 (JWT), subject
 * the account, nothing else but its end. The server subscribes the connection to the account's
 * personal channel itself (channel.ts): who receives what is decided at each publication.
 */
export function connectionToken(
  config: Pick<RealtimeConfig, 'privateKey'>,
  accountId: string,
  now: Date = new Date(),
): { token: string; expiresAt: Date } {
  personalChannel(accountId) // refuses an identifier that could not name a channel
  const exp = Math.floor(now.getTime() / 1000) + TOKEN_SECONDS
  const head = base64url(JSON.stringify({ alg: 'ES256', typ: 'JWT' }))
  const body = base64url(JSON.stringify({ sub: accountId, exp }))
  const signature = sign('sha256', Buffer.from(`${head}.${body}`), {
    key: config.privateKey,
    dsaEncoding: 'ieee-p1363',
  })
  return { token: `${head}.${body}.${base64url(signature)}`, expiresAt: new Date(exp * 1000) }
}

/**
 * GET of the token route (the site's own route file, behind its session): the answer for a signed-in
 * account. `realtime_off` (404) without a server configured; never cached, never cross-origin.
 */
export function tokenResponse(
  config: RealtimeConfig | null,
  accountId: string,
  now: Date = new Date(),
): Response {
  const headers = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' }
  if (!config)
    return new Response(JSON.stringify({ error: 'realtime_off' }), { status: 404, headers })
  const { token, expiresAt } = connectionToken(config, accountId, now)
  return new Response(
    JSON.stringify({ url: config.publicUrl, token, expiresAt: expiresAt.toISOString() }),
    { status: 200, headers },
  )
}
