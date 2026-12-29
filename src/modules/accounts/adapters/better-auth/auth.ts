import { createHash } from 'node:crypto'
import { betterAuth } from 'better-auth'
import type { BetterAuthOptions } from 'better-auth'
import { APIError, createAuthMiddleware, getIP, isAPIError } from 'better-auth/api'
import { emailOTP } from 'better-auth/plugins/email-otp'
import { magicLink } from 'better-auth/plugins/magic-link'
import { expo } from '@better-auth/expo'
import { PostgresDialect } from 'kysely'
import pg from 'pg'
import { APPLE_ORIGIN, appleProvider, isAppleEnabled, type AppleEnv } from './apple'
import { appleRelay, type AppleRelayDeps, type RelayApi } from './apple-relay'
import { blankOAuthTokens, googleProvider, type GoogleEnv } from './google'
import { resolveAuthSecret } from './secret'
import {
  EMAIL_LIMITED_PATHS,
  bodyEmail,
  codesBlocked,
  countFailure,
  countNetwork,
  countSend,
  emailLimitedPath,
  invalidAccountName,
} from './email-limits'

/** Better Auth keeps its tables in their own Postgres schema, away from Payload's. */
export const AUTH_SCHEMA = 'auth'

/** A magic link is single-use and valid for 15 minutes. */
export const MAGIC_LINK_TTL_SECONDS = 900

/** A sign-in code (an app types it instead of following a link): 6 digits, 10 minutes, 3 tries. */
export const SIGN_IN_CODE = { length: 6, ttlSeconds: 600, attempts: 3 } as const

/** What the magic link plugin hands over: the address and the link Better Auth built for it. */
export type SendMagicLink = (data: { email: string; url: string; token: string }) => Promise<void>

/**
 * The sender of the options alone (migration diff, scripts): it refuses to send and never writes
 * the link anywhere (a link is a login). The module composes the real one (`server.ts`).
 */
export function sendMagicLinkPlaceholder(_data: {
  email: string
  url: string
  token: string
}): never {
  throw new Error('Magic link sending is not configured.')
}

/** What `user.deleteUser` hands over: the signed-in user and the confirmation link built for them. */
export type SendDeletionLink = (data: {
  user: { id: string; email: string }
  url: string
  token: string
}) => Promise<void>

/**
 * The review account (a store's reviewer, who reads no mailbox): whether an address is it, and
 * whether a typed code opens it. See application/review-account.ts.
 */
export interface ReviewAccountGate {
  isReviewAddress(email: string): Promise<boolean>
  acceptsCode(email: string, code: string): Promise<boolean>
}

/** No review account: every address signs in by the code sent to it. */
export const noReviewAccount: ReviewAccountGate = {
  isReviewAddress: () => Promise.resolve(false),
  acceptsCode: () => Promise.resolve(false),
}

/** What the module plugs into Better Auth: its emails, and the rest of a deleted account. */
export interface AuthSenders {
  sendMagicLink: SendMagicLink
  /**
   * The 6-digit sign-in code, for the visitor who types it (a mobile app), with the request's
   * `Accept-Language`: no page to read the language from.
   */
  sendSignInCode: (data: {
    email: string
    otp: string
    acceptLanguage: string | null
  }) => Promise<void>
  /** The email that confirms an account deletion; the link is valid 24 hours (Better Auth's default). */
  sendDeletionLink: SendDeletionLink
  /** Runs before Better Auth deletes the user: a failure here leaves the account untouched. */
  beforeUserDeleted: (user: { id: string; email: string }) => Promise<void>
  /** Runs once Better Auth deleted the user, its sessions and accounts. */
  afterUserDeleted: (user: { id: string; email: string }) => Promise<void>
  /** Runs once Better Auth created a user (its first sign-in); none by default. Never throws. */
  afterUserCreated?: (user: { id: string; email: string }) => Promise<void>
  /** After a relay address of Apple joined the account found by its real address (CPT-073). */
  afterRelayLinked?: (link: { from: string; to: string }) => Promise<void>
  /** The review account, if the site has one configured. */
  reviewAccount?: ReviewAccountGate
  /**
   * An address the site will not open an account for (a closed one): no code, no link, and no
   * account by Google or Apple either. Asked only for an address that has no account. None: every
   * address may open one.
   */
  refusesNewAccount?: (email: string) => Promise<boolean>
  /** B4: wrong codes across the site reached the hour's alert (FAILURE_ALERT_PER_HOUR); once. */
  codesWave?: (failures: number) => void
}

/** The code of the refusal of a new account: the clients word it (« Ce compte ne peut pas être créé »). */
export const ACCOUNT_REFUSED = 'ACCOUNT_REFUSED'
const accountRefused = () =>
  new APIError('FORBIDDEN', { message: 'This account cannot be created', code: ACCOUNT_REFUSED })

/**
 * Better Auth's hooks on its users: once a user is created (its first sign-in), the site's modules
 * join to it what they kept for its email (extension `creation`). A site without a sender for it
 * runs nothing.
 */
export function accountHooks(senders: Pick<AuthSenders, 'afterUserCreated' | 'refusesNewAccount'>) {
  return {
    user: {
      create: {
        // An address the site refuses opens no account, whatever the way in (Google, Apple).
        before: async (user: { email: string }) => {
          if (await senders.refusesNewAccount?.(user.email.trim().toLowerCase()))
            throw accountRefused()
        },
        after: async (user: { id: string; email: string }) => {
          await senders.afterUserCreated?.({ id: user.id, email: user.email })
        },
      },
    },
  }
}

const notConfigured = (): never => {
  throw new Error('Account deletion is not configured.')
}

/** The senders of the options alone (migration diff, scripts): none of them sends anything. */
export const placeholderSenders: AuthSenders = {
  sendMagicLink: sendMagicLinkPlaceholder,
  sendSignInCode: notConfigured,
  sendDeletionLink: notConfigured,
  beforeUserDeleted: notConfigured,
  afterUserDeleted: notConfigured,
}

/**
 * Better Auth's code sender, restricted to sign-in: the starter offers no email verification or
 * password reset by code, so those requests send nothing. The review address gets no email either
 * (its code is the one drawn in the administration); the answer stays the same as for any address.
 */
export function signInCodeSender(senders: AuthSenders) {
  const review = senders.reviewAccount ?? noReviewAccount
  return async (
    { email, otp, type }: { email: string; otp: string; type: string },
    ctx?: { headers?: Headers | undefined },
  ) => {
    if (type !== 'sign-in' || (await review.isReviewAddress(email))) return
    const acceptLanguage = ctx?.headers?.get('accept-language') ?? null
    await senders.sendSignInCode({ email, otp, acceptLanguage })
  }
}

/** How Better Auth stores a hashed code (`storeOTP: 'hashed'`): SHA-256, base64url. */
export const storedCodeHash = (code: string) =>
  createHash('sha256').update(code).digest('base64url')

/** The minimal part of Better Auth's internal adapter that a review sign-in writes to. */
interface VerificationStore {
  deleteVerificationByIdentifier(identifier: string): Promise<unknown>
  createVerificationValue(data: {
    identifier: string
    value: string
    expiresAt: Date
  }): Promise<unknown>
}

/**
 * The review code was accepted: Better Auth's own pending code for the address is replaced by it,
 * for one minute, so that the sign-in that follows runs exactly as for any other address (session,
 * cookie, app plugin). A wrong code changes nothing: it fails and counts like any wrong code.
 */
export async function primeReviewCode(store: VerificationStore, email: string, code: string) {
  const identifier = `sign-in-otp-${email}`
  await store.deleteVerificationByIdentifier(identifier)
  await store.createVerificationValue({
    identifier,
    value: `${storedCodeHash(code)}:0`,
    expiresAt: new Date(Date.now() + 60_000),
  })
}

let pool: pg.Pool | undefined

// The module's own small pool on the site database; Payload keeps its own.
function getPool(): pg.Pool {
  const connectionString = process.env['DATABASE_URL']
  if (!connectionString) throw new Error('DATABASE_URL est requis.')
  return (pool ??= new pg.Pool({ connectionString, max: 5 }))
}

/**
 * Better Auth's own limiter runs in production only (as its default). Without a client IP, which
 * is the case in development and in the test suite, every request would share one bucket per path.
 * The code and link paths are left to the module's own counters, per email and per network address
 * (email-limits.ts): Better Auth's three a minute would stop a whole venue behind one wifi.
 */
export function authRateLimit(env: { NODE_ENV?: string | undefined }) {
  return {
    enabled: env.NODE_ENV === 'production',
    storage: 'database',
    customRules: {
      ...Object.fromEntries(EMAIL_LIMITED_PATHS.map((path) => [path, false as const])),
      // Starting a sign-in with a provider sends no email: one a second per network address, so
      // a whole venue behind one wifi signs in (CPT-031), where Better Auth's 3 in 10 s would not.
      '/sign-in/social': { window: 60, max: 60 },
    } as Record<string, false | { window: number; max: number }>,
  } as const
}

const LINK_TARGET_FIELDS = ['callbackURL', 'newUserCallbackURL', 'errorCallbackURL'] as const

/**
 * Where a link sent by email may lead: a path of the site, or the site's own origin. Never the
 * mobile app's scheme, even though it is trusted: the Expo plugin would hand the session cookie to
 * whichever app opens that scheme. The app signs in by code, never by link.
 */
export function isWebLinkTarget(value: unknown, baseURL: string | undefined): boolean {
  if (value === undefined || value === null) return true
  if (typeof value !== 'string') return false
  if (value.startsWith('/')) return !value.startsWith('//') && !value.startsWith('/\\')
  if (!baseURL) return false
  try {
    return new URL(value).origin === new URL(baseURL).origin
  } catch {
    return false
  }
}

/**
 * The Better Auth options: also what `getMigrations()` diffs the database against. The module
 * gives the senders and the site's public origin (`baseURL`, also the one trusted origin), so this
 * bridge depends neither on the site's email settings nor on Payload. Without it, Better Auth would
 * build its links from each request's `Host`. `env` gives the optional providers' credentials
 * (Google, rule CPT-071).
 */
export function getAuthOptions(
  senders: AuthSenders = placeholderSenders,
  baseURL: string | undefined = process.env['APP_URL'] || undefined,
  options: {
    mobileScheme?: string | undefined
    env?: GoogleEnv & AppleEnv
    /** The instance's own sign-in code endpoints, for the relay address of Apple (createAuth). */
    relay?: AppleRelayDeps
  } = {},
) {
  const secret = resolveAuthSecret(process.env)
  // A mobile app of the site (site.config.json, modules.accounts.mobileScheme) is trusted too.
  const app = options.mobileScheme ? [`${options.mobileScheme}://`] : []
  const env = options.env ?? process.env
  // Apple posts its answer from its own origin (form_post, CPT-071).
  const providers = isAppleEnabled(env) ? [APPLE_ORIGIN] : []
  return {
    ...(baseURL ? { baseURL, trustedOrigins: [baseURL, ...app, ...providers] } : {}),
    ...(secret ? { secret } : {}),
    basePath: '/api/auth',
    database: {
      dialect: new PostgresDialect({ pool: getPool() }),
      type: 'postgres',
      schemaName: AUTH_SCHEMA,
      transaction: true,
    },
    rateLimit: authRateLimit(process.env),
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // Return addresses of emailed links must be the site's (see isWebLinkTarget).
        for (const source of [ctx.body, ctx.query] as unknown[]) {
          if (typeof source !== 'object' || source === null) continue
          for (const field of LINK_TARGET_FIELDS)
            if (!isWebLinkTarget(Reflect.get(source, field), baseURL))
              throw new APIError('FORBIDDEN', { message: 'Invalid callbackURL' })
        }
        if (invalidAccountName(ctx.body))
          throw new APIError('BAD_REQUEST', { message: 'Invalid name' })
        // Per network address, then per email, when the limiter runs (in production).
        const limited = emailLimitedPath(ctx.path)
        const email = bodyEmail(ctx.body)
        if (ctx.context.rateLimit.enabled && limited && ctx.request) {
          // Without a client IP (never behind Traefik), every such request shares one counter.
          const network = getIP(ctx.request, ctx.context.options) ?? 'unknown'
          if (!(await countNetwork(getPool(), network, limited, Date.now())))
            throw new APIError('TOO_MANY_REQUESTS', {
              message: 'Too many requests from this network',
            })
        }
        if (ctx.context.rateLimit.enabled && limited && email) {
          if (limited === 'send' && !(await countSend(getPool(), email, Date.now())))
            throw new APIError('TOO_MANY_REQUESTS', { message: 'Too many codes for this address' })
          if (limited === 'verify' && (await codesBlocked(getPool(), email, Date.now())))
            throw new APIError('TOO_MANY_REQUESTS', { message: 'Too many wrong codes' })
        }
        // An address the site refuses gets no code nor link, when it has no account (closed).
        if (limited === 'send' && email && senders.refusesNewAccount)
          if (
            !(await ctx.context.internalAdapter.findUserByEmail(email)) &&
            (await senders.refusesNewAccount(email))
          )
            throw accountRefused()
        // The review account's code, checked after the limits: a blocked address stays blocked.
        const code: unknown = ctx.body ? Reflect.get(Object(ctx.body), 'otp') : undefined
        if (ctx.path === '/sign-in/email-otp' && email && typeof code === 'string')
          if (await (senders.reviewAccount ?? noReviewAccount).acceptsCode(email, code))
            await primeReviewCode(ctx.context.internalAdapter, email, code)
      }),
      // A code refused for an address counts towards its block.
      after: createAuthMiddleware(async (ctx) => {
        if (!ctx.context.rateLimit.enabled || emailLimitedPath(ctx.path) !== 'verify') return
        const email = bodyEmail(ctx.body)
        if (email && isAPIError(ctx.context.returned))
          // B4: a wave of wrong codes across the site is told once an hour, by the module.
          await countFailure(getPool(), email, Date.now(), senders.codesWave)
      }),
    },
    advanced: {
      cookiePrefix: 'customer',
      // Behind Traefik, the same header the starter's own request identity reads.
      ipAddress: { ipAddressHeaders: ['x-real-ip'] },
    },
    // Optional sign-in with Google and Apple (CPT-071). Account linking stays Better Auth's default (on, no
    // trusted provider): a trusted provider would skip the check that the address is verified
    // (CPT-072). Its tokens are never kept (CPT-074).
    socialProviders: { ...googleProvider(env), ...appleProvider(env) },
    databaseHooks: { ...accountHooks(senders), account: blankOAuthTokens },
    user: {
      deleteUser: {
        enabled: true,
        // With a sender, `/delete-user` only ever emails a link: a session alone deletes nothing.
        sendDeleteAccountVerification: ({ user, url, token }) =>
          senders.sendDeletionLink({ user: { id: user.id, email: user.email }, url, token }),
        beforeDelete: (user) => senders.beforeUserDeleted({ id: user.id, email: user.email }),
        afterDelete: (user) => senders.afterUserDeleted({ id: user.id, email: user.email }),
      },
    },
    plugins: [
      magicLink({
        expiresIn: MAGIC_LINK_TTL_SECONDS,
        sendMagicLink: senders.sendMagicLink,
        // Only a SHA-256 of the token is stored: reading the database gives no usable sign-in link.
        storeToken: 'hashed',
      }),
      emailOTP({
        otpLength: SIGN_IN_CODE.length,
        expiresIn: SIGN_IN_CODE.ttlSeconds,
        allowedAttempts: SIGN_IN_CODE.attempts,
        // Only a hash is stored: reading the database gives no usable code.
        storeOTP: 'hashed',
        sendVerificationOTP: signInCodeSender(senders),
      }),
      ...(options.mobileScheme ? [expo()] : []),
      // The relay address of Apple, once (CPT-073): only where Apple is on.
      ...(isAppleEnabled(env) ? [appleRelay(options.relay ?? noRelay)] : []),
    ],
  } satisfies BetterAuthOptions
}

/** A Better Auth instance on the module's pool; the module keeps the one of the process. */
/** Options alone (migration diff, scripts): the relay endpoints refuse, nothing is wired. */
const noRelay: AppleRelayDeps = {
  api: () => {
    throw new Error('Apple relay is not configured.')
  },
}

export function createAuth(
  senders: AuthSenders,
  baseURL: string | undefined,
  options: { mobileScheme?: string | undefined; env?: GoogleEnv & AppleEnv } = {},
) {
  // The relay endpoints call the instance's own code endpoints, so that their limits apply.
  const ready: { api?: RelayApi } = {}
  const relay: AppleRelayDeps = {
    api: () => {
      if (!ready.api) throw new Error('Auth is not ready.')
      return ready.api
    },
    ...(senders.afterRelayLinked ? { linked: senders.afterRelayLinked } : {}),
  }
  const auth = betterAuth(getAuthOptions(senders, baseURL, { ...options, relay }))
  ready.api = auth.api
  return auth
}

export type Auth = ReturnType<typeof createAuth>

/**
 * Deletes a Better Auth user, without its `deleteUser` hooks (they are what calls the rest of the
 * deletion). One statement: its sessions and accounts follow by the `auth` schema's own cascade, so
 * a failure leaves the account whole. Then its pending deletion links. Nothing to do when the user
 * is already gone. A pending sign-in link holds the address, not the user, and expires in 15 minutes.
 */
export async function deleteAuthUser(auth: Auth, userId: string): Promise<void> {
  const { adapter } = await auth.$context
  await adapter.deleteMany({ model: 'user', where: [{ field: 'id', value: userId }] })
  await adapter.deleteMany({
    model: 'verification',
    where: [
      { field: 'value', value: userId },
      { field: 'identifier', operator: 'starts_with', value: 'delete-account-' },
    ],
  })
}

/** Rate limit rows older than this are read by no window (Better Auth's are seconds long). */
export const RATE_LIMIT_RETENTION_MS = 60 * 60 * 1000

/** Sessions expired for longer than this are erased (a session row keeps a device and an address). */
export const SESSION_RETENTION_DAYS = 30

/** A session as the sweep reads it before erasing it: whose, and when it was last used. */
export interface ExpiredSession {
  userId: string
  updatedAt: Date | null
  createdAt: Date | null
}

/**
 * Removes the expired verification rows (an unclicked sign-in link holds the address it was sent
 * to; Better Auth only cleans them up on a later lookup), the rate limit rows no window still
 * reads, and the sessions expired for more than `SESSION_RETENTION_DAYS`: `sessionsEnding` hears of
 * those first (the site keeps each account's last sign-in); if it fails, they stay. Run by the
 * hourly orphan sweep.
 */
export async function purgeExpiredAuthRecords(
  auth: Auth,
  now: Date,
  sessionsEnding?: (sessions: readonly ExpiredSession[]) => Promise<void>,
): Promise<void> {
  const { adapter } = await auth.$context
  await adapter.deleteMany({
    model: 'verification',
    where: [{ field: 'expiresAt', operator: 'lt', value: now }],
  })
  await adapter.deleteMany({
    model: 'rateLimit',
    where: [
      { field: 'lastRequest', operator: 'lt', value: now.getTime() - RATE_LIMIT_RETENTION_MS },
    ],
  })
  // Last: a module that fails keeps the sessions, never the other rows.
  const cutoff = new Date(now.getTime() - SESSION_RETENTION_DAYS * 24 * 60 * 60 * 1000)
  const expired = [{ field: 'expiresAt', operator: 'lt' as const, value: cutoff }]
  if (sessionsEnding) {
    const sessions = await adapter.findMany<ExpiredSession>({ model: 'session', where: expired })
    if (sessions.length > 0) await sessionsEnding(sessions)
  }
  await adapter.deleteMany({ model: 'session', where: expired })
}

/** Which of these Better Auth users still exist. */
export async function existingAuthUsers(
  auth: Auth,
  userIds: readonly string[],
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set()
  const context = await auth.$context
  const users = await context.adapter.findMany<{ id: string }>({
    model: 'user',
    where: [{ field: 'id', operator: 'in', value: [...userIds] }],
    limit: userIds.length,
  })
  return new Set(users.map((user) => user.id))
}

/**
 * CPT-049: the accounts these addresses have now (address in lowercase → user id), read by pages of
 * 500. A failing read throws: never « no account ».
 */
export async function authUsersByEmail(
  auth: Auth,
  emails: readonly string[],
): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  const context = await auth.$context
  for (let start = 0; start < emails.length; start += 500) {
    const page = emails.slice(start, start + 500)
    const users = await context.adapter.findMany<{ id: string; email: string }>({
      model: 'user',
      where: [{ field: 'email', operator: 'in', value: [...page] }],
      limit: page.length,
    })
    for (const user of users) found.set(user.email.trim().toLowerCase(), user.id)
  }
  return found
}

/**
 * The email of the account `userId` now, or null (a deleted account, no id): read on each call,
 * never kept, so an address changed since is the one used.
 */
export async function authUserEmail(auth: Auth, userId: string): Promise<string | null> {
  if (!userId) return null
  const context = await auth.$context
  const user = await context.internalAdapter.findUserById(userId)
  return user?.email ?? null
}

/** What a guard reads of the signed-in account: its id, its age, whether its email is confirmed. */
export interface AccountStanding {
  authUserId: string
  createdAt: Date
  emailVerified: boolean
}

/**
 * The signed-in account of `headers` as a guard reads it (an account a week old, a confirmed
 * email), without extending its session; null signed out. Never its address.
 */
export async function authStanding(auth: Auth, headers: Headers): Promise<AccountStanding | null> {
  const session = await auth.api.getSession({ headers, query: { disableRefresh: true } })
  if (!session) return null
  return {
    authUserId: session.user.id,
    createdAt: new Date(session.user.createdAt),
    emailVerified: session.user.emailVerified,
  }
}

/** Releases the pool (scripts and tests that must exit). */
export async function closeAuthPool(): Promise<void> {
  const open = pool
  pool = undefined
  await open?.end()
}
