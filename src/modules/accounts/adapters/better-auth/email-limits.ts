import { createHash } from 'node:crypto'

/**
 * Limits per email address, on top of Better Auth's per-IP limiter: a sign-in code is the only
 * guard of an account, and an attacker with many addresses would otherwise get a fresh code (and
 * three tries) as often as he likes. Five codes or links per address and per hour; after ten wrong
 * codes, the address cannot sign in by code for an hour, even with the right one.
 */
export const EMAIL_LIMITS = {
  sendsPerWindow: 5,
  failuresBeforeBlock: 10,
  windowMs: 60 * 60 * 1000,
} as const

/**
 * Limits per network address, in place of Better Auth's own for the code paths: a gallery, a
 * vernissage or a fair puts everyone behind one wifi, and Better Auth's three requests a minute
 * (reset only after a quiet minute) blocked a busy venue all evening. A hundred people who each ask
 * again twice still get their code; one address sends at most 300 emails an hour, five an hour to
 * any one address (above). Same fixed window of an hour, from the first request.
 */
export const NETWORK_LIMITS = {
  sendsPerWindow: 300,
  checksPerWindow: 600,
  windowMs: EMAIL_LIMITS.windowMs,
} as const

/**
 * Wrong codes across the whole site in an hour, past which the team is told once (security audit
 * of the 13th of December 2026, B4): codes guessed from many addresses at once, each under its own
 * limits, still show as one wave. Nothing is refused by it: the per-address limits do that.
 */
export const FAILURE_ALERT_PER_HOUR = 300
/** The counter key of the site's wrong codes (B4), next to Better Auth's own keys. */
export const SITE_FAILURES_KEY = 'codes-failed:site'

/** The longest account name, and no control characters (it is shown in emails and the admin). */
export const ACCOUNT_NAME_MAX_LENGTH = 80

/** Paths that email a code or a link to the address of the body. */
const SEND_PATHS = new Set([
  '/email-otp/send-verification-otp',
  '/sign-in/magic-link',
  '/email-otp/request-password-reset',
  '/forget-password/email-otp',
])

/** Paths that check a code typed for the address of the body. */
const VERIFY_PATHS = new Set([
  '/sign-in/email-otp',
  '/email-otp/check-verification-otp',
  '/email-otp/verify-email',
  '/email-otp/reset-password',
])

export type EmailLimitedPath = 'send' | 'verify'

/** Every path limited here; Better Auth's own limiter leaves them to these counters. */
export const EMAIL_LIMITED_PATHS: readonly string[] = [...SEND_PATHS, ...VERIFY_PATHS]

export function emailLimitedPath(path: string): EmailLimitedPath | undefined {
  if (SEND_PATHS.has(path)) return 'send'
  if (VERIFY_PATHS.has(path)) return 'verify'
  return undefined
}

/** The address of a request body, as Better Auth stores it (trimmed, lowercase). */
export function bodyEmail(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const email: unknown = Reflect.get(body, 'email')
  if (typeof email !== 'string') return undefined
  const normalized = email.trim().toLowerCase()
  return normalized === '' ? undefined : normalized
}

/**
 * The counter keys of an address. Only a hash of the address is stored: the limit table says
 * nothing about who tried to sign in. The prefix keeps them apart from Better Auth's own keys.
 */
export function emailLimitKeys(email: string) {
  const hash = createHash('sha256').update(email).digest('hex')
  return { send: `email-send:${hash}`, failure: `email-fail:${hash}` }
}

/** The counter keys of a network address, hashed like an email's (an address is personal data). */
export function networkLimitKeys(address: string) {
  const hash = createHash('sha256').update(address).digest('hex')
  return { send: `network-send:${hash}`, verify: `network-verify:${hash}` }
}

/** Whether a request body carries an account name the site refuses. */
export function invalidAccountName(body: unknown): boolean {
  if (typeof body !== 'object' || body === null || !Reflect.has(body, 'name')) return false
  const name: unknown = Reflect.get(body, 'name')
  if (name === undefined || name === null) return false
  if (typeof name !== 'string') return true
  return name.length > ACCOUNT_NAME_MAX_LENGTH || /\p{Cc}/u.test(name)
}

/** What the counters need from the database: one parameterised query. */
export interface LimitQuery {
  query(text: string, values: unknown[]): Promise<{ rows: Record<string, unknown>[] }>
}

// Better Auth's own `rateLimit` table (key, count, lastRequest in milliseconds): its rows older
// than an hour are removed by the hourly sweep (purgeExpiredAuthRecords), when no window reads them.
const TABLE = 'auth."rateLimit"'

/**
 * Counts one request under `key`, in a window of an hour that starts with the first one
 * (`lastRequest` is the start of the window), and returns the count of the window.
 */
async function countInWindow(db: LimitQuery, key: string, now: number): Promise<number> {
  const { rows } = await db.query(
    `INSERT INTO ${TABLE} (id, key, count, "lastRequest") VALUES ($1, $1, 1, $2::bigint)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN "rateLimit"."lastRequest" <= $2::bigint - $3::bigint THEN 1
                    ELSE "rateLimit".count + 1 END,
       "lastRequest" = CASE WHEN "rateLimit"."lastRequest" <= $2::bigint - $3::bigint THEN $2::bigint
                            ELSE "rateLimit"."lastRequest" END
     RETURNING count`,
    [key, now, EMAIL_LIMITS.windowMs],
  )
  const count = Number(rows[0]?.['count'])
  return Number.isSafeInteger(count) ? count : Number.POSITIVE_INFINITY
}

/** Counts one code or link sent to the address. Returns whether this one is still allowed. */
export async function countSend(db: LimitQuery, email: string, now: number): Promise<boolean> {
  const count = await countInWindow(db, emailLimitKeys(email).send, now)
  return count <= EMAIL_LIMITS.sendsPerWindow
}

/**
 * Counts one code or link sent (`send`), or one code tried (`verify`), from a network address.
 * Returns whether this one is still allowed.
 */
export async function countNetwork(
  db: LimitQuery,
  address: string,
  path: EmailLimitedPath,
  now: number,
): Promise<boolean> {
  const count = await countInWindow(db, networkLimitKeys(address)[path], now)
  const max = path === 'send' ? NETWORK_LIMITS.sendsPerWindow : NETWORK_LIMITS.checksPerWindow
  return count <= max
}

/**
 * Counts one wrong code for the address. `lastRequest` is the last failure: the count goes on as
 * long as failures come less than an hour apart, and the block lasts an hour after the last one.
 * Counted for the whole site too: `alert` is called once, when the hour reaches
 * FAILURE_ALERT_PER_HOUR (B4).
 */
export async function countFailure(
  db: LimitQuery,
  email: string,
  now: number,
  alert?: (failures: number) => void,
): Promise<void> {
  const site = await countInWindow(db, SITE_FAILURES_KEY, now)
  if (site === FAILURE_ALERT_PER_HOUR) alert?.(site)
  const key = emailLimitKeys(email).failure
  await db.query(
    `INSERT INTO ${TABLE} (id, key, count, "lastRequest") VALUES ($1, $1, 1, $2::bigint)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN "rateLimit"."lastRequest" <= $2::bigint - $3::bigint THEN 1
                    ELSE "rateLimit".count + 1 END,
       "lastRequest" = $2::bigint`,
    [key, now, EMAIL_LIMITS.windowMs],
  )
}

/** Whether the address made ten wrong codes, the last one less than an hour ago. */
export async function codesBlocked(db: LimitQuery, email: string, now: number): Promise<boolean> {
  const key = emailLimitKeys(email).failure
  const { rows } = await db.query(
    `SELECT count FROM ${TABLE} WHERE key = $1 AND "lastRequest" > $2::bigint - $3::bigint`,
    [key, now, EMAIL_LIMITS.windowMs],
  )
  return Number(rows[0]?.['count'] ?? 0) >= EMAIL_LIMITS.failuresBeforeBlock
}

/**
 * CPT-106: the codes of « Vous avez déjà un compte ? » after Apple's hidden address, counted by the
 * relay account itself (10 sent and 10 tried an hour), whether or not the request's network address
 * is known (M6 of the audit of 28 December 2026: the endpoints call the code from the server).
 */
export const RELAY_LIMITS = { perWindow: 10 } as const

/** Counts one code sent or tried for the relay account; whether this one is still allowed. */
export async function countRelay(
  db: LimitQuery,
  relayUserId: string,
  kind: EmailLimitedPath,
  now: number,
): Promise<boolean> {
  const hash = createHash('sha256').update(relayUserId).digest('hex')
  const count = await countInWindow(db, `relay-${kind}:${hash}`, now)
  return count <= RELAY_LIMITS.perWindow
}
