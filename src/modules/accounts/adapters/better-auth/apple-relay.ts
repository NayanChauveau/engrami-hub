// The address Apple hides (refonte du kit, 272, rule CPT-073 of the cadrage): once, just after a
// first Apple sign-in with a relay address, the person may find the account they already have.
// A code sent to their real address joins Apple to that account; the relay account, opened a
// moment before and holding nothing, goes. Two endpoints of Better Auth's own, so no route of the
// site changes: the code is sent and checked by the sign-in code's own endpoints, with their limits.
import type { BetterAuthPlugin } from 'better-auth'
import { APIError, createAuthEndpoint, sessionMiddleware } from 'better-auth/api'
import { setSessionCookie } from 'better-auth/cookies'
import { isRelayAddress } from './apple'

/** How long after the Apple sign-in the question stays open: it is asked once, right then. */
export const RELAY_WINDOW_MS = 30 * 60 * 1000

/** The sign-in code's own endpoints, called through the instance so their limits apply. */
export interface RelayApi {
  sendVerificationOTP: (call: {
    body: { email: string; type: 'sign-in' }
    headers: Headers
  }) => Promise<unknown>
  signInEmailOTP: (call: {
    body: { email: string; otp: string }
    headers: Headers
  }) => Promise<{ token: string; user: { id: string } }>
}

export interface AppleRelayDeps {
  api: () => RelayApi
  /** After the move: what the site kept for the relay account (its customer) goes too. */
  linked?: (link: { from: string; to: string }) => Promise<void>
  /**
   * CPT-106: whether one more code may leave (`send`) or be tried (`verify`) for this relay
   * account. These endpoints call the code's own endpoints from the server, without the visitor's
   * request (M6 of the audit of 28 December 2026): the module counts here, by the relay account
   * and by the network address of the request it is given. None: no limit of their own.
   */
  allows?: (kind: 'send' | 'verify', relayUserId: string, request?: Request) => Promise<boolean>
  /** CPT-106 (B22): whether the site keeps anything for the relay account; it is then not erased. */
  holds?: (relayUserId: string) => Promise<boolean>
}

/** The code of the refusal to erase a relay account that holds something (CPT-106). */
export const RELAY_NOT_EMPTY = 'RELAY_NOT_EMPTY'

/** Refuses one more code for the relay account past its limit (CPT-106), 429 like any code limit. */
export async function guardRelay(
  deps: Pick<AppleRelayDeps, 'allows'>,
  kind: 'send' | 'verify',
  relayUserId: string,
  request?: Request,
): Promise<void> {
  if (deps.allows && !(await deps.allows(kind, relayUserId, request)))
    throw new APIError('TOO_MANY_REQUESTS', { message: 'Too many codes for this relay account' })
}

/** Refuses to erase a relay account the site keeps something for (CPT-106, B22): 409. */
export async function guardRelayEmpty(
  deps: Pick<AppleRelayDeps, 'holds'>,
  relayUserId: string,
): Promise<void> {
  if (await deps.holds?.(relayUserId))
    throw new APIError('CONFLICT', {
      message: 'The relay account holds something',
      code: RELAY_NOT_EMPTY,
    })
}

/**
 * Whether the question is still open for this account: its address is a relay one, it signs in
 * only with Apple, and it was opened less than `RELAY_WINDOW_MS` ago.
 */
export function relayPending(
  user: { email: string; createdAt: Date },
  providers: readonly string[],
  now: Date,
): boolean {
  return (
    isRelayAddress(user.email) &&
    providers.length === 1 &&
    providers[0] === 'apple' &&
    now.getTime() - user.createdAt.getTime() <= RELAY_WINDOW_MS
  )
}

/** The body's text field, trimmed; refused when absent (the bridge imports no schema library). */
function field(body: unknown, name: string): string {
  const value: unknown =
    typeof body === 'object' && body !== null ? Reflect.get(body, name) : undefined
  if (typeof value !== 'string' || !value.trim())
    throw new APIError('BAD_REQUEST', { message: `Missing ${name}` })
  return value.trim()
}

/** An address as an email field accepts it: something, one @, a dotted domain. */
const isAddress = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)

export function appleRelay(deps: AppleRelayDeps) {
  /** The signed-in relay account, if the question is still open for it; refused otherwise. */
  async function openRelay(ctx: {
    context: {
      session: { user: { id: string; email: string; createdAt: Date } }
      adapter: {
        findMany: <T>(query: {
          model: string
          where: { field: string; value: string }[]
        }) => Promise<T[]>
      }
    }
  }) {
    const { user } = ctx.context.session
    const accounts = await ctx.context.adapter.findMany<{ providerId: string }>({
      model: 'account',
      where: [{ field: 'userId', value: user.id }],
    })
    const providers = accounts.map((account) => account.providerId)
    if (!relayPending(user, providers, new Date()))
      throw new APIError('FORBIDDEN', { message: 'No relay address to link' })
    return user
  }

  return {
    id: 'apple-relay',
    endpoints: {
      // Whether the question is open for the signed-in account: the app asks right after Apple's
      // sheet, as the site's « Mon compte » does with ?relais=apple.
      appleRelayPending: createAuthEndpoint(
        '/apple-relay/pending',
        { method: 'GET', use: [sessionMiddleware] },
        async (ctx) => {
          const { user } = ctx.context.session
          const accounts = await ctx.context.adapter.findMany<{ providerId: string }>({
            model: 'account',
            where: [{ field: 'userId', value: user.id }],
          })
          const providers = accounts.map((account) => account.providerId)
          return ctx.json({ pending: relayPending(user, providers, new Date()) })
        },
      ),
      appleRelaySendCode: createAuthEndpoint(
        '/apple-relay/send-code',
        { method: 'POST', use: [sessionMiddleware] },
        async (ctx) => {
          const relay = await openRelay(ctx)
          const email = field(ctx.body, 'email')
          if (!isAddress(email) || isRelayAddress(email))
            throw new APIError('BAD_REQUEST', { message: 'A real address is needed' })
          await guardRelay(deps, 'send', relay.id, ctx.request)
          await deps.api().sendVerificationOTP({
            body: { email, type: 'sign-in' },
            headers: ctx.headers ?? new Headers(),
          })
          return ctx.json({ status: true })
        },
      ),
      appleRelayLink: createAuthEndpoint(
        '/apple-relay/link',
        { method: 'POST', use: [sessionMiddleware] },
        async (ctx) => {
          const relay = await openRelay(ctx)
          const email = field(ctx.body, 'email')
          const otp = field(ctx.body, 'otp')
          if (!isAddress(email) || isRelayAddress(email))
            throw new APIError('BAD_REQUEST', { message: 'A real address is needed' })
          // Before the code is used: a relay account that holds something is never erased (B22).
          await guardRelayEmpty(deps, relay.id)
          await guardRelay(deps, 'verify', relay.id, ctx.request)
          // A wrong or expired code throws here, counted like any code (CPT-031).
          const signed = await deps.api().signInEmailOTP({
            body: { email, otp },
            headers: ctx.headers ?? new Headers(),
          })
          const target = signed.user.id
          const { adapter, internalAdapter } = ctx.context
          const held = await adapter.findOne<{ id: string }>({
            model: 'account',
            where: [
              { field: 'userId', value: target },
              { field: 'providerId', value: 'apple' },
            ],
          })
          // The account found keeps its own Apple sign-in if it has one; otherwise it takes this one.
          if (!held)
            await adapter.update({
              model: 'account',
              where: [
                { field: 'userId', value: relay.id },
                { field: 'providerId', value: 'apple' },
              ],
              update: { userId: target },
            })
          // The relay account goes, with its sessions (the auth schema's cascade).
          await adapter.delete({ model: 'user', where: [{ field: 'id', value: relay.id }] })
          await deps.linked?.({ from: relay.id, to: target })
          const session = await internalAdapter.findSession(signed.token)
          if (!session) throw new APIError('INTERNAL_SERVER_ERROR')
          await setSessionCookie(ctx, session)
          return ctx.json({ status: true })
        },
      ),
    },
  } satisfies BetterAuthPlugin
}
