import { fail, ok, type Result } from './result'

/**
 * A notice about a deck (« Signaler ce deck »): why, and for a copyright claim which work and how
 * to reach the person who sends it (the hosting provider's notice-and-action: LCEN art. 6, DSA
 * art. 16). Pure rules: the use cases store, notify and settle.
 */
export const DECK_REPORT_REASONS = ['copyright', 'illegal', 'personal_data', 'other'] as const
export type DeckReportReason = (typeof DECK_REPORT_REASONS)[number]

/** The work concerned (a book, its edition, the pages or figures). */
export const MAX_REPORT_WORK = 300
export const MAX_REPORT_DETAILS = 2000
/** RFC 5321's longest address. */
export const MAX_REPORT_CONTACT = 254

/** The reporter's contact is erased when the report is settled, and at the latest after this. */
export const REPORT_CONTACT_DAYS = 180
/** A settled report (deck, reason, details, outcome) is deleted this long after it was settled. */
export const SETTLED_REPORT_DAYS = 365

export type DeckReportRefusal =
  | 'invalid_reason'
  | 'work_required'
  | 'contact_required'
  | 'invalid_contact'
  | 'details_required'
  | 'too_long'

export interface DeckReportInput {
  reason: unknown
  work: unknown
  details: unknown
  contact: unknown
}

export interface DeckReportFields {
  reason: DeckReportReason
  /** Empty unless the reason is copyright. */
  work: string
  details: string
  /** An e-mail address, or null. */
  contact: string | null
}

/**
 * Text as stored: `\r\n` and `\r` become `\n`, C0 control characters other than `\n` and `\t`
 * are removed, then it is trimmed. Anything but a string is empty.
 */
export function cleanReportText(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B-\u001F]/g, '')
    .trim()
}

/** One address, no spaces, a dot in its domain: enough to write back, not a full RFC check. */
export const isContactAddress = (text: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)

const isReason = (value: unknown): value is DeckReportReason =>
  (DECK_REPORT_REASONS as readonly unknown[]).includes(value)

/**
 * The report's fields once checked: a known reason; for copyright, the work and a contact (so
 * that Engrami can ask for proof and answer); for « other », some details; a contact, when given,
 * is an address; nothing over its length. The work is dropped for the other reasons.
 */
export function deckReportFields(
  input: DeckReportInput,
): Result<DeckReportFields, DeckReportRefusal> {
  if (!isReason(input.reason)) return fail('invalid_reason')
  const reason = input.reason
  const work = reason === 'copyright' ? cleanReportText(input.work) : ''
  const details = cleanReportText(input.details)
  const contact = cleanReportText(input.contact)
  if (
    work.length > MAX_REPORT_WORK ||
    details.length > MAX_REPORT_DETAILS ||
    contact.length > MAX_REPORT_CONTACT
  )
    return fail('too_long')
  if (reason === 'copyright' && work === '') return fail('work_required')
  if (reason === 'copyright' && contact === '') return fail('contact_required')
  if (contact !== '' && !isContactAddress(contact)) return fail('invalid_contact')
  if (reason === 'other' && details === '') return fail('details_required')
  return ok({ reason, work, details, contact: contact === '' ? null : contact })
}

const DAY = 24 * 60 * 60 * 1000

/** What the daily purge removes at `now`: contacts sent before the first date, reports settled before the second. */
export function reportRetention(now: Date): { contactsBefore: Date; settledBefore: Date } {
  return {
    contactsBefore: new Date(now.getTime() - REPORT_CONTACT_DAYS * DAY),
    settledBefore: new Date(now.getTime() - SETTLED_REPORT_DAYS * DAY),
  }
}
