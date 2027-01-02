/**
 * The journal of an account's security events (the sign-in architecture, doc 71, « Événements de
 * sécurité »): one row per event, whose account, what, by which way, on which client and device,
 * when. Never a network address nor any content. Kept a year, then erased by the hourly sweep; it
 * goes with the account. Mon compte does not show it; the administration reads it.
 *
 * Two events ask for a notice to the person (CPT-101, CPT-107): a passkey added, an identity of a
 * provider linked. The accounts module depends on no other module: each event is handed to the
 * site's modules (extension `accounts`, key `security`), and the one that sends notices writes it
 * through `notify` (the notifications module), in the person's language.
 */

export const SECURITY_EVENT_KINDS = [
  'sign_in',
  'sign_in.refused',
  'passkey.added',
  'passkey.removed',
  'identity.linked',
  'identity.unlinked',
  'session.closed',
  'sessions.closed_all',
] as const

export type SecurityEventKind = (typeof SECURITY_EVENT_KINDS)[number]

export const isSecurityEventKind = (kind: string): kind is SecurityEventKind =>
  (SECURITY_EVENT_KINDS as readonly string[]).includes(kind)

export interface SecurityEvent {
  authUserId: string
  kind: SecurityEventKind
  /** The way: `email-code`, `google`, `passkey`… when the event has one. */
  method?: string | null
  client?: 'app' | 'web' | null
  /** The short label of the device (CPT-103), never its address. */
  device?: string | null
  at: Date
}

/** The events the person is told of by email (CPT-101: a passkey added; CPT-107: an identity linked). */
export const NOTICE_KINDS: ReadonlySet<SecurityEventKind> = new Set<SecurityEventKind>([
  'passkey.added',
  'identity.linked',
])

/** A year, then the hourly sweep erases the event. */
export const SECURITY_EVENT_RETENTION_DAYS = 365

/** An event as the site's modules hear it: whether the person is to be told by email. */
export type HeardSecurityEvent = SecurityEvent & { notice: boolean }

export interface AccountSecurityExtension {
  /**
   * Runs once the event is in the journal. A module that sends notices sends one when `notice`
   * (keyed by the event, so twice is once). A failure is reported and stops nothing.
   */
  securityEvent(event: HeardSecurityEvent): Promise<void>
}

export function isAccountSecurityExtension(
  value: unknown,
): value is { security: AccountSecurityExtension } {
  if (typeof value !== 'object' || value === null) return false
  const security: unknown = Reflect.get(value, 'security')
  return (
    typeof security === 'object' &&
    security !== null &&
    typeof Reflect.get(security, 'securityEvent') === 'function'
  )
}

/** Each module hears the event in turn; one that fails is reported, the others still hear it. */
export async function tellSecurityEvent(
  extensions: readonly AccountSecurityExtension[],
  event: HeardSecurityEvent,
  report: (error: unknown) => void,
): Promise<void> {
  for (const extension of extensions) {
    try {
      await extension.securityEvent(event)
    } catch (error) {
      report(error)
    }
  }
}
