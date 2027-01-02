/**
 * What may leave for the error tracker: nothing that identifies a person in clear. One filter for
 * the site's server and browser (src/core/errors/tracking.ts) and for an app, applied to every
 * event and every breadcrumb before it is sent (Sentry's `beforeSend` / `beforeBreadcrumb`).
 * Plain TypeScript, no import: the site reads it under `@packages/errors`, an app as sources.
 * - fields named like personal or secret data are replaced whatever their value, at any depth;
 * - in every remaining string, emails, IBANs, card numbers and French tax numbers are masked;
 * - in addresses (full URLs and paths), the query string and fragment are dropped; on a private
 *   page (the caller's `privatePath`: the site's is its one list, src/core/http/analytics.ts)
 *   every segment past the fixed start of its template is masked, whatever it looks like (MES-005); elsewhere any long
 *   opaque segment with digits (a sign-in link, a token of an unlisted page), and a token made of
 *   parts joined by dots, one of them long and opaque, are masked;
 *   Stripe identifiers (pi_…, evt_…, acct_…) are kept, they are what finds an operation in Stripe;
 * - the request keeps its method and cleaned address only: no cookies, headers, body or query;
 * - the user keeps its internal id only (never email, name or IP address).
 */
export const MASK = '[masqué]'

/**
 * Masks the secret segments of a private page's path, any other path kept as it is. Without it,
 * only token-like segments are masked (an app has no private page).
 */
export type PrivatePath = (path: string) => string

// Not `name` or `code` alone: error names and codes (`card_declined`) are what makes a report useful,
// and Sentry's own contexts (`os.name`, `browser.name`) use them.
const SENSITIVE_KEY =
  /(e-?mail|iban|^bic$|tax.?id|fiscal|siret|siren|passw|pwd|token|secret|otp|one.?time|verification.?code|sign.?in.?code|authorization|cookie|^session$|session.?(?:token|secret|cookie)|address|adresse|street|phone|t[ée]l[ée]phone|first.?name|last.?name|full.?name|display.?name|(?:holder|buyer|legal|company|customer).?name|^nom$|pr[ée]nom|birth|naissance|card.?number|cvc|ssn|ip.?address|^ip$|signature)/i

const STRIPE_ID =
  /^(?:acct|ba|card|ch|cs|cus|dp|du|evt|in|ii|pi|pm|po|prod|price|pyr|py|re|seti|si|sub|tml|tmr|tok|tr|txn|we)_[A-Za-z0-9]+$/

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
// Two letters, two check digits, then 11 to 30 alphanumerics, optionally grouped by four.
const IBAN = /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g
// 13 to 19 digits, optionally grouped (card numbers, French tax numbers: 13 digits).
const LONG_NUMBER = /\b\d(?:[ -]?\d){12,18}\b/g
const ADDRESS = /(?:https?:\/\/[^\s"'<>]+|(?<![\w.])\/[^\s"'<>]*)/g
const OPAQUE_SEGMENT = /^[A-Za-z0-9_-]{20,}$/

/**
 * Masks a path segment that looks like a token (long, opaque, with digits), keeps Stripe ids. A
 * signed token made of parts joined by dots (`L1.r.<order>.<signature>`) is masked whole when one
 * of its three or more parts is long and opaque; a file name or a version keeps its dots.
 */
function cleanSegment(segment: string): string {
  if (STRIPE_ID.test(segment)) return segment
  if (OPAQUE_SEGMENT.test(segment) && /\d/.test(segment)) return MASK
  const parts = segment.split('.')
  return parts.length >= 3 && parts.some((part) => OPAQUE_SEGMENT.test(part)) ? MASK : segment
}

/** An address without query string, fragment or token segment. */
export function scrubAddress(address: string, privatePath?: PrivatePath): string {
  const cut = address.search(/[?#]/)
  const bare = cut === -1 ? address : address.slice(0, cut)
  const origin = /^https?:\/\/[^/]+/.exec(bare)?.[0] ?? ''
  const path = bare.slice(origin.length)
  const kept = privatePath ? privatePath(path) : path
  return origin + kept.split('/').map(cleanSegment).join('/')
}

export function scrubText(text: string, privatePath?: PrivatePath): string {
  return text
    .replace(EMAIL, MASK)
    .replace(ADDRESS, (address) => scrubAddress(address, privatePath))
    .replace(IBAN, (match) => (/\d.*\d.*\d.*\d/.test(match.slice(4)) ? MASK : match))
    .replace(LONG_NUMBER, MASK)
}

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key)
}

/** A deep copy with sensitive fields replaced and every string cleaned. */
export function scrubValue(value: unknown, privatePath?: PrivatePath): unknown {
  const scrub = (item: unknown, depth: number): unknown => {
    if (typeof item === 'string') return scrubText(item, privatePath)
    if (item === null || typeof item !== 'object') return item
    if (depth > 8) return MASK
    if (Array.isArray(item)) return item.map((entry) => scrub(entry, depth + 1))
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(item)) {
      out[key] =
        isSensitiveKey(key) && entry !== null && entry !== undefined
          ? MASK
          : scrub(entry, depth + 1)
    }
    return out
  }
  return scrub(value, 0)
}

/** The parts of a Sentry event this filter reads and rewrites (structural: no SDK import). */
export interface ScrubbableEvent {
  message?: string | undefined
  logentry?: { message?: string | undefined; params?: unknown[] | undefined } | undefined
  exception?:
    { values?: { type?: string | undefined; value?: string | undefined }[] | undefined } | undefined
  request?:
    | {
        url?: string | undefined
        method?: string | undefined
      }
    | undefined
  user?: { id?: string | number | undefined } | undefined
  extra?: Record<string, unknown> | undefined
  contexts?: Record<string, unknown> | undefined
  tags?: Record<string, unknown> | undefined
  breadcrumbs?: ScrubbableBreadcrumb[] | undefined
  transaction?: string | undefined
  culprit?: string | undefined
  server_name?: string | undefined
}

export interface ScrubbableBreadcrumb {
  message?: string | undefined
  data?: Record<string, unknown> | undefined
}

export function scrubBreadcrumb<T extends ScrubbableBreadcrumb>(crumb: T, privatePath?: PrivatePath): T {
  return {
    ...crumb,
    ...(crumb.message !== undefined ? { message: scrubText(crumb.message, privatePath) } : {}),
    ...(crumb.data !== undefined
      ? { data: scrubValue(crumb.data, privatePath) as Record<string, unknown> }
      : {}),
  }
}

export function scrubEvent<T extends ScrubbableEvent>(event: T, privatePath?: PrivatePath): T {
  const out: T = { ...event }
  if (out.message !== undefined) out.message = scrubText(out.message, privatePath)
  if (out.transaction !== undefined) out.transaction = scrubAddress(out.transaction, privatePath)
  if (out.culprit !== undefined) out.culprit = scrubText(out.culprit, privatePath)
  if (out.logentry)
    out.logentry = {
      ...out.logentry,
      ...(out.logentry.message !== undefined
        ? { message: scrubText(out.logentry.message, privatePath) }
        : {}),
      ...(out.logentry.params
        ? { params: scrubValue(out.logentry.params, privatePath) as unknown[] }
        : {}),
    }
  if (out.exception?.values)
    out.exception = {
      ...out.exception,
      values: out.exception.values.map((value) => ({
        ...value,
        ...(value.value !== undefined ? { value: scrubText(value.value, privatePath) } : {}),
      })),
    }
  if (out.request)
    out.request = {
      ...(out.request.method ? { method: out.request.method } : {}),
      ...(out.request.url ? { url: scrubAddress(out.request.url, privatePath) } : {}),
    }
  if (out.user) out.user = out.user.id !== undefined ? { id: out.user.id } : {}
  if (out.extra) out.extra = scrubValue(out.extra, privatePath) as Record<string, unknown>
  if (out.contexts) out.contexts = scrubValue(out.contexts, privatePath) as Record<string, unknown>
  if (out.tags) out.tags = scrubValue(out.tags, privatePath) as Record<string, unknown>
  if (out.breadcrumbs)
    out.breadcrumbs = out.breadcrumbs.map((crumb) => scrubBreadcrumb(crumb, privatePath))
  // The host name of the server is not personal, but the tracker does not need it either.
  delete out.server_name
  return out
}
