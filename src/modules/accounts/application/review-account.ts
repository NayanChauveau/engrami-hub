import { REVIEW_ACCOUNT } from './review-account-rules'

export { REVIEW_ACCOUNT }

/**
 * The review account: one address, chosen in the administration, that signs in with a fixed code
 * instead of a code by email. A store reviewer (Apple's App Review) reads no mailbox, yet must
 * sign in. The code is drawn by the server, shown once to the administrator, kept as an HMAC only
 * (../review-account.ts), valid until a date at most 30 days ahead, and revocable. Every other
 * address signs in as before.
 */
const DAY_MS = 24 * 60 * 60 * 1000

/** What the administration keeps: the address, the code's HMAC and its end date. */
export interface ReviewAccountSettings {
  email?: string | null | undefined
  codeDigest?: string | null | undefined
  expiresAt?: string | Date | null | undefined
}

/** The address as Better Auth stores it: trimmed, lowercase. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

/** The end date of a code drawn now for `days` days (1 to 30), or why it is refused. */
export function reviewCodeExpiry(days: unknown, now: Date): Date | string {
  if (typeof days !== 'number' || !Number.isInteger(days))
    return 'La durée doit être un nombre de jours entier.'
  if (days < 1 || days > REVIEW_ACCOUNT.maxDays)
    return `La durée doit être comprise entre 1 et ${String(REVIEW_ACCOUNT.maxDays)} jours.`
  return new Date(now.getTime() + days * DAY_MS)
}

/** Whether the settings hold a code that may still open the account at `now`. */
export function reviewCodeActive(settings: ReviewAccountSettings, now: Date): boolean {
  if (!settings.email || !settings.codeDigest || !settings.expiresAt) return false
  const end = new Date(settings.expiresAt).getTime()
  // A date beyond the limit (written by hand in the database) is not trusted either.
  return (
    Number.isFinite(end) &&
    end > now.getTime() &&
    end <= now.getTime() + REVIEW_ACCOUNT.maxDays * DAY_MS
  )
}

/** Whether `email` is the review address of the settings (code active or not). */
export function isReviewAddress(settings: ReviewAccountSettings, email: string): boolean {
  return Boolean(settings.email) && normalizeEmail(settings.email ?? '') === normalizeEmail(email)
}

/**
 * Whether `code` opens the review account for `email`: the review address, a code still active,
 * six digits matching the kept HMAC (`matches`, compared in constant time by the caller), and no
 * reason to refuse (real money).
 */
export function reviewCodeAccepted(input: {
  settings: ReviewAccountSettings
  email: string
  code: string
  now: Date
  refused: boolean
  matches: (digest: string, email: string, code: string) => boolean
}): boolean {
  const { settings, email, code, now, refused, matches } = input
  if (refused || !isReviewAddress(settings, email) || !reviewCodeActive(settings, now)) return false
  if (!new RegExp(`^\\d{${String(REVIEW_ACCOUNT.codeLength)}}$`).test(code)) return false
  return matches(String(settings.codeDigest), email, code)
}

/**
 * What a payment module tells the rest of the site (core extension `live-payments`): whether the
 * site takes real money. The review account is refused as soon as one says yes, or cannot say.
 */
export interface LivePaymentsExtension {
  takesRealMoney(environment: NodeJS.ProcessEnv): boolean
}

export function isLivePaymentsExtension(value: unknown): value is LivePaymentsExtension {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'takesRealMoney') === 'function'
  )
}

/** Whether a payment module takes real money; an error counts as yes (fail closed). */
export function realMoneyTaken(
  extensions: readonly LivePaymentsExtension[],
  environment: NodeJS.ProcessEnv,
): boolean {
  return extensions.some((extension) => {
    try {
      return extension.takesRealMoney(environment)
    } catch {
      return true
    }
  })
}

export const REAL_MONEY_REFUSAL =
  'Le site prend de l’argent réel : le compte de démonstration est fermé. Le révoquer.'
