import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { preproductionStage, type StageEnvironment } from '../stage'

/**
 * The access code of a preproduction stage (deploy.stages; STAGE_ACCESS_CODE, set by the stage's
 * deploy): without it the stage shows its access page only. Production never has one: the gate
 * exists only where `preproductionStage` names a stage (src/core/stage.ts).
 *
 * - A visitor types the code on `/<locale>/acces` (form posted to `/api/acces`), or opens a link
 *   with `?code=…` (a QR shown at a demo): a signed cookie (httpOnly, 30 days) opens the rest.
 * - The stage's app sends the code in the `x-stage-access` header of every request and image.
 * - Wrong codes are limited: 5 per address and per 15 minutes, 200 per hour for everyone. The
 *   right code passes before the hour's limit for everyone (a stranger's guesses never close the
 *   stage to those who have it), never before an address's wait (else waiting would not stop
 *   guessing). One count per address, typed codes and the app's header together (audit of
 *   10 December 2026, B1: two counts doubled an address's tries). From the header, only different
 *   wrong codes count: the app repeating its one wrong code takes one try of the browser of the
 *   same house, never more; guessing through the header is limited like typing.
 * - The code has 8 digits (audit of 10 December 2026, B1: 4 digits fell in 50 hours): any other
 *   length is no code, and the stage stays closed to everyone (deploy/release.py refuses it too).
 * - Open without the code: the access page and what it needs, and the deploy's health routes.
 */
export const ACCESS_COOKIE = 'stage_access'
export const ACCESS_HEADER = 'x-stage-access'
export const ACCESS_PATH = '/api/acces'
export const accessPagePath = (locale: string) => `/${locale}/acces`

const DAY = 24 * 60 * 60 * 1000
export const COOKIE_DAYS = 30
export const PER_ADDRESS = { attempts: 5, windowMs: 15 * 60 * 1000 }
export const EVERYONE = { attempts: 200, windowMs: 60 * 60 * 1000 }
const CODE = /^\d{8}$/

/**
 * The paths open without the code: the access page, its assets, the deploy's health checks, and
 * the public prefixes the site names (`stageAccess.openPaths`: a file a third party loads without
 * the code, like a font Stripe's frame reads). None by default.
 */
export function openWithoutCode(pathname: string, openPaths: readonly string[] = []): boolean {
  return (
    openPaths.some((prefix) => pathname.startsWith(prefix)) ||
    /^\/(fr|en)\/acces\/?$/.test(pathname) ||
    pathname === ACCESS_PATH ||
    pathname === '/api/health' ||
    pathname === '/api/ready' ||
    pathname.startsWith('/_next/static/') ||
    pathname === '/site-icon.svg' ||
    pathname === '/favicon.ico'
  )
}

export interface StageAccess {
  stage: string
  /** Empty when the stage's deploy set none: then nobody gets in (closed, never open). */
  code: string
  secret: string
}

/** The gate of this server, or null: production and local work have none. */
export function stageAccess(environment: StageEnvironment): StageAccess | null {
  const stage = preproductionStage(environment)
  if (!stage) return null
  const code = environment['STAGE_ACCESS_CODE'] ?? ''
  return {
    stage,
    code: CODE.test(code) ? code : '',
    secret: environment['PAYLOAD_SECRET'] ?? '',
  }
}

const same = (a: string, b: string) => {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

const signature = (access: StageAccess, expires: number) =>
  createHmac('sha256', access.secret)
    .update(`${access.stage}:${access.code}:${String(expires)}`)
    .digest('base64url')

/** The cookie's value: its end, and a signature that a new code or secret voids. */
export function accessCookie(access: StageAccess, now: number): { value: string; maxAge: number } {
  const expires = now + COOKIE_DAYS * DAY
  return { value: `${String(expires)}.${signature(access, expires)}`, maxAge: COOKIE_DAYS * 86400 }
}

export function validCookie(access: StageAccess, value: string | undefined, now: number): boolean {
  if (!access.code || !access.secret || !value) return false
  const [end, signed] = value.split('.')
  const expires = Number(end)
  if (!Number.isSafeInteger(expires) || expires <= now || !signed) return false
  return same(signed, signature(access, expires))
}

export const rightCode = (access: StageAccess, typed: string | null | undefined) =>
  Boolean(access.code) && typeof typed === 'string' && same(typed.trim(), access.code)

/** Where a code came from: typed by a person (form, link) or sent by the stage's app (header). */
export type CodeSource = 'typed' | 'app'
/** Why a code is refused: wrong, this address must wait, or everyone must (the hour's limit). */
export type Refusal = 'code' | 'address' | 'everyone'

interface Count {
  count: number
  since: number
  /** The app's wrong codes already counted, hashed: only a new one counts again. */
  codes: Set<string>
}

const digest = (code: string) => createHash('sha256').update(code).digest('base64url').slice(0, 16)

/**
 * Wrong codes, counted in memory (one server; a restart forgets them): per address, whatever their
 * source, then for everyone. `check` answers a code; `blocked` says whether this address, or
 * everyone, must wait.
 */
export class WrongCodes {
  private readonly byAddress = new Map<string, Count>()
  private everyone = { count: 0, since: 0 }

  private hour(now: number) {
    if (now - this.everyone.since >= EVERYONE.windowMs) this.everyone = { count: 0, since: now }
  }

  private waiting(address: string, now: number): Count | null {
    const entry = this.byAddress.get(address)
    return entry && now - entry.since < PER_ADDRESS.windowMs && entry.count >= PER_ADDRESS.attempts
      ? entry
      : null
  }

  blocked(address: string, now: number): 'address' | 'everyone' | null {
    this.hour(now)
    if (this.everyone.count >= EVERYONE.attempts) return 'everyone'
    return this.waiting(address, now) ? 'address' : null
  }

  /**
   * A code from this address: in (refused null), or why not and until when. The address's wait
   * first, then the right code; any other counts as wrong, over the hour's limit for everyone too.
   */
  check(
    address: string,
    code: string | null | undefined,
    access: StageAccess,
    now: number,
    from: CodeSource = 'typed',
  ): { refused: Refusal | null; until: number | null } {
    const waiting = this.waiting(address, now)
    if (waiting) return { refused: 'address', until: waiting.since + PER_ADDRESS.windowMs }
    if (rightCode(access, code)) return { refused: null, until: null }
    this.hour(now)
    const full = this.everyone.count >= EVERYONE.attempts
    // Counted for the address even then: the right code still opens, so an address whose tries
    // were no longer counted could go through every code.
    this.wrong(address, now, from, code ?? '')
    return full
      ? { refused: 'everyone', until: this.everyone.since + EVERYONE.windowMs }
      : { refused: 'code', until: null }
  }

  wrong(address: string, now: number, from: CodeSource = 'typed', code = '') {
    const counts = this.byAddress
    let entry = counts.get(address)
    if (!entry || now - entry.since >= PER_ADDRESS.windowMs) {
      entry = { count: 0, since: now, codes: new Set() }
      counts.set(address, entry)
    }
    if (from === 'app') {
      const key = digest(code)
      if (entry.codes.has(key)) return
      entry.codes.add(key)
    }
    entry.count += 1
    this.hour(now)
    this.everyone.count += 1
    // Bounded: an address list never grows without end.
    if (counts.size > 10_000)
      for (const [key, value] of counts)
        if (now - value.since >= PER_ADDRESS.windowMs) counts.delete(key)
  }
}

/**
 * The time to try again, to the minute and rounded up (the time shown always works), Paris time:
 * « 18 h 42 » in French, « 6:42 PM » in English.
 */
export function retryTime(locale: 'fr' | 'en', at: number): string {
  const minute = 60_000
  const parts = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-US', {
    timeZone: 'Europe/Paris',
    hour: 'numeric',
    minute: '2-digit',
    hour12: locale === 'en',
  }).formatToParts(new Date(Math.ceil(at / minute) * minute))
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((value) => value.type === type)?.value ?? ''
  return locale === 'fr'
    ? `${part('hour')} h ${part('minute')}`
    : `${part('hour')}:${part('minute')} ${part('dayPeriod').toUpperCase()}`
}

/** The retry time of an access page's address, if it is one still to come (at most 2 hours). */
export function retryAt(value: unknown, now = Date.now()): number | null {
  const at = typeof value === 'string' && /^\d{13}$/.test(value) ? Number(value) : NaN
  return at > now && at - now <= 2 * 60 * 60 * 1000 ? at : null
}

/** The visitor's address as the proxy in front (Traefik) gives it: X-Real-Ip, else the last hop. */
export function clientAddress(headers: Headers): string {
  const real = headers.get('x-real-ip')?.trim()
  if (real) return real
  const forwarded = headers.get('x-forwarded-for')?.split(',').at(-1)?.trim()
  return forwarded || 'unknown'
}

/** A path inside the site to go back to after the code (never another site). */
export function safeNext(value: string | null | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/'
  return value
}
