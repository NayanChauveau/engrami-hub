/**
 * Sessions, devices and the security journal on Better Auth (doc 71, série K3). The bridge imports
 * nothing of the module: the session policy (application/session-policy.ts) and what is done with
 * each event (application/security-events.ts) are handed in by server.ts, their shapes repeated
 * here.
 *
 * - CPT-102: each session gets its client (`app` or `web`) and the end its client's length gives;
 *   it slides at most once a day (`slideOnRead`, after `/get-session`), Better Auth's own refresh
 *   being off since it knows one length only. Its network address is not kept.
 * - CPT-103: the live sessions of an account, its own first, without token nor address.
 * - CPT-104: closing one session only ever erases one of the account that asks; closing all keeps
 *   this one if the person says so. No cookie cache: a closed session is closed at once.
 * - The journal: one row per event, in `securityEvent`, which goes with its user (cascade).
 */
import type { BetterAuthPlugin } from 'better-auth'
import { APIError, createAuthEndpoint, sessionMiddleware } from 'better-auth/api'
import { setSessionCookie } from 'better-auth/cookies'

type SessionClient = 'app' | 'web'

/** The policy of the site (application/session-policy.ts, `SessionPolicyOf`). */
export interface SessionPolicy {
  longestSeconds: number
  endFor(client: SessionClient, now: Date): Date
  clientOf(headers: { get(name: string): string | null }): SessionClient
  deviceOf(userAgent: string | null | undefined, client: SessionClient): string
}

/** An event of the journal (application/security-events.ts, `SecurityEvent`). */
export interface SecurityEventRecord {
  authUserId: string
  kind: string
  method?: string | null
  client?: SessionClient | null
  device?: string | null
  at: Date
}

/** The events the person is told of (application/security-events.ts, `NOTICE_KINDS`). */
export const SECURITY_NOTICES: ReadonlySet<string> = new Set(['passkey.added', 'identity.linked'])

/** A year (application/security-events.ts, `SECURITY_EVENT_RETENTION_DAYS`). */
const EVENT_RETENTION_MS = 365 * 24 * 60 * 60 * 1000

/** A session slides at most once a day. */
const SLIDE_EVERY_MS = 24 * 60 * 60 * 1000

/** Better Auth's one length without a policy (the options alone): its own 7 days. */
const DEFAULT_EXPIRES_IN = 7 * 24 * 60 * 60

/** The session's two fields of ours: never written by a request (`input: false`). */
export const SESSION_FIELDS = {
  client: { type: 'string', required: false, input: false },
  device: { type: 'string', required: false, input: false },
} as const

interface Where {
  field: string
  value: string | number | boolean | Date | null
  operator?: 'lt' | 'gt' | 'ne' | 'eq'
}

/** The part of Better Auth's adapter this file uses. */
export interface DevicesAdapter {
  findMany<T>(args: { model: string; where?: Where[] }): Promise<T[]>
  create<T>(args: { model: string; data: Record<string, unknown> }): Promise<T>
  deleteMany(args: { model: string; where: Where[] }): Promise<number>
}

/** What the journal does with an event once written: the module hands it to the site's modules. */
export type SecurityEventTold = (event: SecurityEventRecord & { notice: boolean }) => unknown

/** The session of a request, as Better Auth's hooks receive it. */
export interface HookContext {
  path?: string
  headers?: Headers | undefined
  request?: Request | undefined
  body?: unknown
  context?: unknown
}

/**
 * The journal's writer for Better Auth's hooks and routes: on the request's own adapter, then
 * handed over. A failure is reported and never stops the sign-in nor the closing.
 */
export function journalOf(told?: SecurityEventTold, failed?: (error: unknown) => void) {
  return async (event: SecurityEventRecord, ctx: HookContext | null): Promise<void> => {
    const context: unknown = ctx?.context
    const adapter: unknown =
      typeof context === 'object' && context !== null ? Reflect.get(context, 'adapter') : null
    if (typeof adapter !== 'object' || adapter === null) return
    try {
      await recordSecurityEvent(adapter as Pick<DevicesAdapter, 'create'>, event, {
        ...(told ? { told } : {}),
      })
    } catch (error) {
      failed?.(error)
    }
  }
}

/** The way a sign-in came by, read from the path that opened its session (and its body). */
export function signInMethodOf(path: string | undefined, body: unknown): string | null {
  if (!path) return null
  if (path.startsWith('/sign-in/email-otp')) return 'email-code'
  if (path.startsWith('/magic-link/verify')) return 'email-link'
  if (path.startsWith('/apple-relay/')) return 'apple'
  if (path.startsWith('/passkey/verify-authentication')) return 'passkey'
  const callback = /^\/callback\/([a-z0-9-]+)/.exec(path)
  if (callback?.[1]) return callback[1]
  if (path === '/sign-in/social' && typeof body === 'object' && body !== null) {
    const provider: unknown = Reflect.get(body, 'provider')
    if (typeof provider === 'string') return provider
  }
  return null
}

/**
 * A refused sign-in (a wrong or expired code) of an account that exists: the address of the
 * request only finds the account, the event is kept under its id (rule 8 ter: never by address).
 * An address without an account keeps nothing.
 */
export function refusedSignInOf(
  path: string,
  found: { user: { id: string } } | null,
  now: Date,
): SecurityEventRecord | null {
  if (!found) return null
  return {
    authUserId: found.user.id,
    kind: 'sign_in.refused',
    method: signInMethodOf(path, null),
    at: now,
  }
}

/**
 * CPT-107: a provider's identity joined to an account already open (not the one that opens it,
 * created with its user in the same sign-in, within the minute).
 */
export function identityLinked(
  account: { providerId: string },
  user: { createdAt: Date | string } | null,
  now: Date,
): boolean {
  if (account.providerId === 'credential' || !user) return false
  return now.getTime() - new Date(user.createdAt).getTime() > 60_000
}

/** Writes an event in the journal, then hands it over with whether a notice is due. */
export async function recordSecurityEvent(
  adapter: Pick<DevicesAdapter, 'create'>,
  event: SecurityEventRecord,
  options: { id?: () => string; told?: SecurityEventTold } = {},
): Promise<void> {
  await adapter.create({
    model: 'securityEvent',
    data: {
      ...(options.id ? { id: options.id() } : {}),
      userId: event.authUserId,
      kind: event.kind,
      method: event.method ?? null,
      client: event.client ?? null,
      device: event.device ?? null,
      createdAt: event.at,
    },
  })
  await options.told?.({ ...event, notice: SECURITY_NOTICES.has(event.kind) })
}

/** The journal of an account, oldest first. */
export async function securityEventRows(
  adapter: Pick<DevicesAdapter, 'findMany'>,
  userId: string,
): Promise<SecurityEventRecord[]> {
  const rows = await adapter.findMany<{
    userId: string
    kind: string
    method: string | null
    client: SessionClient | null
    device: string | null
    createdAt: Date | string
  }>({ model: 'securityEvent', where: [{ field: 'userId', value: userId }] })
  return rows
    .map((row) => ({
      authUserId: row.userId,
      kind: row.kind,
      method: row.method ?? null,
      client: row.client ?? null,
      device: row.device ?? null,
      at: new Date(row.createdAt),
    }))
    .sort((a, b) => a.at.getTime() - b.at.getTime())
}

/** The events older than a year go (the hourly sweep). */
export async function purgeSecurityEvents(
  adapter: Pick<DevicesAdapter, 'deleteMany'>,
  now: Date,
): Promise<void> {
  await adapter.deleteMany({
    model: 'securityEvent',
    where: [
      { field: 'createdAt', operator: 'lt', value: new Date(now.getTime() - EVENT_RETENTION_MS) },
    ],
  })
}

/** A session in « Appareils » (CPT-103): no token, no address, no user agent. */
export interface DeviceSession {
  id: string
  client: SessionClient | null
  device: string | null
  createdAt: Date
  lastUsedAt: Date
  current: boolean
}

interface SessionRow {
  id: string
  userId: string
  client?: SessionClient | null
  device?: string | null
  createdAt: Date | string
  updatedAt?: Date | string | null
  expiresAt: Date | string
}

/** The live sessions of an account: the one asking first, then the last used first. */
export async function liveSessionRows(
  adapter: Pick<DevicesAdapter, 'findMany'>,
  userId: string,
  currentId: string | null,
  now: Date,
): Promise<DeviceSession[]> {
  const rows = await adapter.findMany<SessionRow>({
    model: 'session',
    where: [
      { field: 'userId', value: userId },
      { field: 'expiresAt', operator: 'gt', value: now },
    ],
  })
  return rows
    .map((row) => ({
      id: row.id,
      client: row.client ?? null,
      device: row.device ?? null,
      createdAt: new Date(row.createdAt),
      lastUsedAt: new Date(row.updatedAt ?? row.createdAt),
      current: row.id === currentId,
    }))
    .sort(
      (a, b) =>
        Number(b.current) - Number(a.current) || b.lastUsedAt.getTime() - a.lastUsedAt.getTime(),
    )
}

/** CPT-104: closes one session, only if it is the account's; whether one went. */
export async function closeSessionRow(
  adapter: Pick<DevicesAdapter, 'deleteMany'>,
  userId: string,
  sessionId: string,
): Promise<boolean> {
  const gone = await adapter.deleteMany({
    model: 'session',
    where: [
      { field: 'id', value: sessionId },
      { field: 'userId', value: userId },
    ],
  })
  return gone > 0
}

/** CPT-104: closes every session of the account, but `keepId` when given; how many went. */
export async function closeAllSessionRows(
  adapter: Pick<DevicesAdapter, 'deleteMany'>,
  userId: string,
  keepId?: string,
): Promise<number> {
  return adapter.deleteMany({
    model: 'session',
    where: [
      { field: 'userId', value: userId },
      ...(keepId ? [{ field: 'id', operator: 'ne' as const, value: keepId }] : []),
    ],
  })
}

/**
 * The new end of a session read now, or null when nothing is to be written: used again more than a
 * day after its last slide, it goes on for its client's length; expired, it stays so. A session
 * from before (no client) takes the site's length, the shorter one by default.
 */
export function slidSession(
  policy: SessionPolicy | undefined,
  session: { client?: string | null; updatedAt: Date | string; expiresAt: Date | string },
  now: Date,
): Date | null {
  if (!policy) return null
  if (new Date(session.expiresAt) <= now) return null
  if (now.getTime() - new Date(session.updatedAt).getTime() < SLIDE_EVERY_MS) return null
  return policy.endFor(session.client === 'app' ? 'app' : 'web', now)
}

/**
 * Better Auth's hooks on its sessions: at creation, the client, the device and the client's end,
 * and no network address; then the sign-in in the journal, by its way.
 */
export function sessionHooks(
  policy: SessionPolicy | undefined,
  clock: () => Date = () => new Date(),
  record?: (event: SecurityEventRecord, ctx: HookContext | null) => Promise<void>,
) {
  return {
    create: {
      before: <T extends Record<string, unknown>>(session: T, ctx: HookContext | null) => {
        const noAddress = { ...session, ipAddress: null }
        if (!policy) return Promise.resolve({ data: noAddress })
        const headers = ctx?.headers ?? ctx?.request?.headers ?? new Headers()
        const client = policy.clientOf(headers)
        const userAgent = typeof session['userAgent'] === 'string' ? session['userAgent'] : null
        return Promise.resolve({
          data: {
            ...noAddress,
            expiresAt: policy.endFor(client, clock()),
            client,
            device: policy.deviceOf(headers.get('user-agent') ?? userAgent, client),
          },
        })
      },
      after: async (
        session: { userId: string; client?: SessionClient | null; device?: string | null },
        ctx: HookContext | null,
      ) => {
        await record?.(
          {
            authUserId: session.userId,
            kind: 'sign_in',
            method: signInMethodOf(ctx?.path, ctx?.body),
            client: session.client ?? null,
            device: session.device ?? null,
            at: clock(),
          },
          ctx,
        )
      },
    },
  }
}

/**
 * CPT-102, after `/get-session` (not asked to keep the session as it is, as a page's read is):
 * the session slides by its client's length, at most once a day, and its cookie with it.
 */
export async function slideOnRead(
  ctx: {
    path: string
    query?: unknown
    context: {
      returned?: unknown
      internalAdapter: {
        updateSession(
          token: string,
          data: { expiresAt: Date; updatedAt: Date },
        ): Promise<Record<string, unknown> | null>
      }
    }
  },
  policy: SessionPolicy | undefined,
  now: Date,
): Promise<void> {
  if (!policy || ctx.path !== '/get-session') return
  if (
    typeof ctx.query === 'object' &&
    ctx.query !== null &&
    Reflect.get(ctx.query, 'disableRefresh')
  )
    return
  const returned = ctx.context.returned
  if (typeof returned !== 'object' || returned === null) return
  const session: unknown = Reflect.get(returned, 'session')
  const user: unknown = Reflect.get(returned, 'user')
  if (typeof session !== 'object' || session === null || typeof user !== 'object' || !user) return
  const row = session as {
    token: string
    client?: string | null
    updatedAt: Date | string
    expiresAt: Date | string
  }
  const end = slidSession(policy, row, now)
  if (!end) return
  const updated = await ctx.context.internalAdapter.updateSession(row.token, {
    expiresAt: end,
    updatedAt: now,
  })
  if (!updated) return
  const maxAge = Math.round((end.getTime() - now.getTime()) / 1000)
  await setSessionCookie(
    ctx as unknown as Parameters<typeof setSessionCookie>[0],
    { session: updated, user } as unknown as Parameters<typeof setSessionCookie>[1],
    false,
    { maxAge },
  )
}

/** The options of Better Auth's sessions: the longest length, the slide of ours, our two fields. */
export function sessionOptions(policy: SessionPolicy | undefined) {
  return {
    expiresIn: policy?.longestSeconds ?? DEFAULT_EXPIRES_IN,
    updateAge: SLIDE_EVERY_MS / 1000,
    // Our slide (slideOnRead) follows the client's length; Better Auth's knows only one.
    disableSessionRefresh: true,
    additionalFields: SESSION_FIELDS,
  }
}

const sessionId = (body: unknown) => {
  const id: unknown = typeof body === 'object' && body !== null ? Reflect.get(body, 'id') : null
  return typeof id === 'string' && id.length > 0 && id.length <= 128 ? id : null
}

/**
 * « Appareils » (CPT-103, CPT-104): the live sessions of the signed-in account, and closing one or
 * all, each closing in the journal. The journal's table, `securityEvent`, is declared here.
 */
export function devicesPlugin(
  record: (event: SecurityEventRecord, ctx: HookContext | null) => Promise<void> = () =>
    Promise.resolve(),
) {
  return {
    id: 'accounts-devices',
    schema: {
      securityEvent: {
        fields: {
          userId: {
            type: 'string',
            required: true,
            references: { model: 'user', field: 'id', onDelete: 'cascade' },
            index: true,
          },
          kind: { type: 'string', required: true },
          method: { type: 'string', required: false },
          client: { type: 'string', required: false },
          device: { type: 'string', required: false },
          createdAt: { type: 'date', required: true },
        },
      },
    },
    endpoints: {
      accountDevices: createAuthEndpoint(
        '/account/devices',
        { method: 'GET', use: [sessionMiddleware] },
        async (ctx) => {
          const { session, user } = ctx.context.session
          const sessions = await liveSessionRows(
            ctx.context.adapter,
            user.id,
            session.id,
            new Date(),
          )
          return ctx.json({ sessions })
        },
      ),
      accountDevicesClose: createAuthEndpoint(
        '/account/devices/close',
        { method: 'POST', use: [sessionMiddleware] },
        async (ctx) => {
          const { session, user } = ctx.context.session
          const id = sessionId(ctx.body)
          if (!id) throw new APIError('BAD_REQUEST', { message: 'A session id is needed' })
          // Another account's session, or one already gone: the same answer, nothing said of it.
          if (!(await closeSessionRow(ctx.context.adapter, user.id, id)))
            throw new APIError('NOT_FOUND', { message: 'No such session' })
          await record(
            {
              authUserId: user.id,
              kind: 'session.closed',
              client: (session as { client?: SessionClient | null }).client ?? null,
              device: (session as { device?: string | null }).device ?? null,
              at: new Date(),
            },
            ctx,
          )
          return ctx.json({ status: true, current: id === session.id })
        },
      ),
      accountDevicesCloseAll: createAuthEndpoint(
        '/account/devices/close-all',
        { method: 'POST', use: [sessionMiddleware] },
        async (ctx) => {
          const { session, user } = ctx.context.session
          const keep =
            typeof ctx.body === 'object' &&
            ctx.body !== null &&
            Reflect.get(ctx.body, 'keepCurrent') === true
          const closed = await closeAllSessionRows(
            ctx.context.adapter,
            user.id,
            keep ? session.id : undefined,
          )
          await record(
            {
              authUserId: user.id,
              kind: 'sessions.closed_all',
              client: (session as { client?: SessionClient | null }).client ?? null,
              device: (session as { device?: string | null }).device ?? null,
              at: new Date(),
            },
            ctx,
          )
          return ctx.json({ status: true, closed })
        },
      ),
    },
  } satisfies BetterAuthPlugin
}
