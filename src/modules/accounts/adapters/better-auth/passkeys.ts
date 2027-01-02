/**
 * Passkeys on Better Auth (connexion pour 5 ans, doc 71, série K4; CPT-098 to CPT-101, CPT-103 to
 * CPT-105). The bridge imports nothing of the module: what is decided (a recent sign-in, the name
 * of a new passkey) and the confirmation codes are handed in by server.ts (`PasskeyDeps`).
 *
 * - CPT-100: a passkey is added to a signed-in account, never opens one (no passkey-first sign-up).
 * - CPT-101: adding one asks for a sign-in of less than ten minutes, else a code by email typed
 *   first (`/account/passkeys/code`, `/account/passkeys/confirm`), which opens the gesture for that
 *   session for ten minutes. Only the public key is kept; a passkey serves this site's domain only.
 * - CPT-103: « Appareils » lists each passkey with its name, when it was added and last served.
 * - Adding and removing one go to the journal; an added one is told by email (the journal's notice).
 */
import { passkey } from '@better-auth/passkey'
import type { BetterAuthPlugin } from 'better-auth'
import {
  APIError,
  createAuthEndpoint,
  createAuthMiddleware,
  getSessionFromCtx,
  isAPIError,
  sessionMiddleware,
} from 'better-auth/api'
import type { HookContext, SecurityEventRecord } from './devices'

/** What the module decides and does for passkeys (application/passkeys.ts, the step-up codes). */
export interface PasskeyDeps {
  /** Whether a session opened recently enough to add a passkey without a code (CPT-101). */
  recent(openedAt: Date | string, now: Date): boolean
  /** The name of a new passkey, from the device of the session that adds it. */
  nameOf(device: string | null | undefined): string
  /** Sends a confirmation code to the account's address, in the language the request asks. */
  sendCode(user: { id: string; email: string }, acceptLanguage: string | null): Promise<void>
  check(authUserId: string, code: string): Promise<'ok' | 'wrong' | 'expired'>
  /** Opens the gesture for this session once the code is right, for ten minutes. */
  grant(authUserId: string, sessionId: string): Promise<void>
  held(authUserId: string, sessionId: string): Promise<boolean>
}

/** Options alone (migration diff, the contract): a passkey can be neither confirmed nor added. */
export const noPasskeys: PasskeyDeps = {
  recent: () => false,
  nameOf: () => 'Passkey',
  sendCode: () => Promise.reject(new Error('Passkeys are not configured.')),
  check: () => Promise.resolve('expired'),
  grant: () => Promise.reject(new Error('Passkeys are not configured.')),
  held: () => Promise.resolve(false),
}

/** The route that opens the system's sheet to add a passkey: gated here (CPT-101). */
export const PASSKEY_REGISTER_PATH = '/passkey/generate-register-options'
/** The routes of a passkey's sign-in, counted by network address like the codes (CPT-105). */
export const PASSKEY_SIGN_IN_PATHS: ReadonlySet<string> = new Set([
  '/passkey/generate-authenticate-options',
  '/passkey/verify-authentication',
])

type SignedIn = NonNullable<Awaited<ReturnType<typeof getSessionFromCtx>>>

const deviceOf = (signed: SignedIn) => (signed.session as { device?: string | null }).device ?? null
const clientOf = (signed: SignedIn) =>
  (signed.session as { client?: 'app' | 'web' | null }).client ?? null

/**
 * CPT-101, before the sheet opens: a signed-in account, whose session opened less than ten minutes
 * ago or typed its code since. Else 403 `RECENT_SIGN_IN_REQUIRED`: the screen asks for the code.
 */
export async function gatePasskeyRegistration(
  ctx: Parameters<typeof getSessionFromCtx>[0],
  deps: PasskeyDeps,
  now: Date,
): Promise<void> {
  const signed = await getSessionFromCtx(ctx)
  if (!signed) throw new APIError('UNAUTHORIZED', { message: 'A session is needed' })
  if (deps.recent(signed.session.createdAt, now)) return
  if (await deps.held(signed.user.id, signed.session.id)) return
  throw new APIError('FORBIDDEN', {
    message: 'A recent sign-in is needed',
    code: 'RECENT_SIGN_IN_REQUIRED',
  })
}

const stringField = (body: unknown, field: string) => {
  const value: unknown = typeof body === 'object' && body !== null ? Reflect.get(body, field) : null
  return typeof value === 'string' ? value : null
}

/**
 * The passkey plugin of the site: its domain (the host of `baseURL`; the pre-production has its
 * own, so its passkeys never open the production), its name, and the module's rules.
 */
export function passkeyPlugin(baseURL: string | undefined, siteName: string, deps: PasskeyDeps) {
  const origin = baseURL ? new URL(baseURL) : null
  return passkey({
    rpID: origin?.hostname ?? 'localhost',
    rpName: siteName,
    ...(origin ? { origin: origin.origin } : {}),
    // A passkey the device keeps and offers by itself (the email field's suggestion, CPT-099).
    authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
    registration: {
      // Our own gate (CPT-101) replaces Better Auth's « fresh session » of a day.
      requireSession: false,
      // CPT-100: never a passkey without an account.
      resolveUser: () => {
        throw new APIError('UNAUTHORIZED', { message: 'A passkey is added to a signed-in account' })
      },
      afterVerification: async ({ ctx }) => {
        const signed = await getSessionFromCtx(ctx)
        return { name: deps.nameOf(signed ? deviceOf(signed) : null) }
      },
    },
    authentication: {
      // CPT-103: when each passkey last served (this plugin's field, `lastUsedAt`).
      afterVerification: async ({ ctx, clientData }) => {
        await ctx.context.adapter.update({
          model: 'passkey',
          where: [{ field: 'credentialID', value: clientData.id }],
          update: { lastUsedAt: new Date() },
        })
      },
    },
  })
}

/**
 * « Appareils » for passkeys (CPT-101, CPT-103): the account's passkeys, and the code asked before
 * one is added when the sign-in is not recent. Adding and removing go to the journal.
 */
export function accountPasskeysPlugin(
  deps: PasskeyDeps,
  record: (event: SecurityEventRecord, ctx: HookContext | null) => Promise<void> = () =>
    Promise.resolve(),
) {
  return {
    id: 'accounts-passkeys',
    schema: {
      passkey: { fields: { lastUsedAt: { type: 'date', required: false } } },
    },
    hooks: {
      after: [
        {
          matcher: (ctx: { path?: string }) =>
            ctx.path === '/passkey/verify-registration' || ctx.path === '/passkey/delete-passkey',
          handler: createAuthMiddleware(async (ctx) => {
            if (isAPIError(ctx.context.returned)) return
            const signed = await getSessionFromCtx(ctx)
            if (!signed) return
            await record(
              {
                authUserId: signed.user.id,
                kind: ctx.path === '/passkey/delete-passkey' ? 'passkey.removed' : 'passkey.added',
                method: 'passkey',
                client: clientOf(signed),
                device: deviceOf(signed),
                at: new Date(),
              },
              ctx,
            )
          }),
        },
      ],
    },
    endpoints: {
      accountPasskeys: createAuthEndpoint(
        '/account/passkeys',
        { method: 'GET', use: [sessionMiddleware] },
        async (ctx) => {
          const rows = await ctx.context.adapter.findMany<{
            id: string
            name: string | null
            createdAt: Date | string | null
            lastUsedAt: Date | string | null
          }>({
            model: 'passkey',
            where: [{ field: 'userId', value: ctx.context.session.user.id }],
          })
          const passkeys = rows
            .map((row) => ({
              id: row.id,
              name: row.name ?? 'Passkey',
              createdAt: row.createdAt ? new Date(row.createdAt) : null,
              lastUsedAt: row.lastUsedAt ? new Date(row.lastUsedAt) : null,
            }))
            .sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0))
          return ctx.json({ passkeys })
        },
      ),
      // CPT-101: a code first when the sign-in is not recent; `needed: false`, the sheet at once.
      accountPasskeysCode: createAuthEndpoint(
        '/account/passkeys/code',
        { method: 'POST', use: [sessionMiddleware] },
        async (ctx) => {
          const { session, user } = ctx.context.session
          if (deps.recent(session.createdAt, new Date())) return ctx.json({ needed: false })
          await deps.sendCode(
            { id: user.id, email: user.email },
            ctx.request?.headers.get('accept-language') ?? null,
          )
          return ctx.json({ needed: true })
        },
      ),
      accountPasskeysConfirm: createAuthEndpoint(
        '/account/passkeys/confirm',
        { method: 'POST', use: [sessionMiddleware] },
        async (ctx) => {
          const { session, user } = ctx.context.session
          const code = stringField(ctx.body, 'code')?.replace(/\s/g, '') ?? ''
          if (!/^\d{6}$/.test(code))
            throw new APIError('BAD_REQUEST', { message: 'A code is needed', code: 'WRONG_CODE' })
          const checked = await deps.check(user.id, code)
          if (checked === 'wrong')
            throw new APIError('FORBIDDEN', { message: 'Wrong code', code: 'WRONG_CODE' })
          if (checked === 'expired')
            throw new APIError('FORBIDDEN', { message: 'Code expired', code: 'CODE_EXPIRED' })
          await deps.grant(user.id, session.id)
          return ctx.json({ status: true })
        },
      ),
    },
  } satisfies BetterAuthPlugin
}
