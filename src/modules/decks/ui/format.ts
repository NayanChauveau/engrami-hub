import type { Locale } from '@/core/i18n/locales'
import type { DeckStatus } from '../domain/status'

/**
 * A date and time as the author reads it (the hub's time zone, Paris); without the time for a day
 * given as midnight UTC (« 5 oct. 2026 »).
 */
export const formatDate = (locale: Locale, date: Date, withTime = true): string =>
  new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    dateStyle: 'medium',
    ...(withTime ? { timeStyle: 'short' } : {}),
    timeZone: 'Europe/Paris',
  }).format(date)

/** A rating's average as the reader reads it, one decimal (« 4,0 », "4.0"). */
export const formatAverage = (locale: Locale, average: number): string =>
  new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(average)

/** A language's name in the reader's language (`fr` → "français"), or its code when unknown. */
export function languageName(locale: Locale, code: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? code
  } catch {
    return code
  }
}

/** A language's own name, capitalised as it starts a label (`fr` → "Français"), or its code. */
export function languageAutonym(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code
    return name.charAt(0).toLocaleUpperCase(code) + name.slice(1)
  } catch {
    return code
  }
}

const MINUTE = 60_000
const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 60 * MINUTE],
  ['month', 30 * 24 * 60 * MINUTE],
  ['week', 7 * 24 * 60 * MINUTE],
  ['day', 24 * 60 * MINUTE],
  ['hour', 60 * MINUTE],
  ['minute', MINUTE],
]

/**
 * How long ago `date` was, seen at `now`, in the largest whole unit: « il y a 2 j », "2 days ago"
 * (short style; months and years in full, « il y a 2 mois », since « 2 m. » reads as minutes).
 * `null` under a minute, or for a date ahead of `now`: the caller says « just now ».
 */
export function relativeTime(locale: Locale, date: Date, now: Date): string | null {
  const elapsed = now.getTime() - date.getTime()
  for (const [unit, size] of UNITS) {
    const value = Math.floor(elapsed / size)
    if (value < 1) continue
    const style = unit === 'year' || unit === 'month' ? 'long' : 'short'
    return new Intl.RelativeTimeFormat(locale, { style, numeric: 'always' }).format(-value, unit)
  }
  return null
}

// A version that starts with a date (CI versions: `2026-11-30T09:12:33Z+abc1234`).
const DATED = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?Z)?(?:\+(.+))?$/
const COMMIT = /^[0-9a-f]{7,40}$/

/**
 * A version as a reader reads it: its date ("30 nov. 2026"), with the time when asked, then what
 * follows the `+` unless it is a commit id (`+v0.1.3` → "· v0.1.3"). Any other version string is
 * shown as it is: versions are opaque, this only dresses the common CI shape.
 */
export function versionLabel(locale: Locale, version: string, withTime = false): string {
  const match = DATED.exec(version)
  if (!match) return version
  const [, day = '', time, suffix] = match
  const date = new Date(`${day}T${time ?? '12:00'}:00Z`)
  if (Number.isNaN(date.getTime())) return version
  const label = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    dateStyle: 'medium',
    ...(withTime && time ? { timeStyle: 'short' } : {}),
    timeZone: time ? 'Europe/Paris' : 'UTC',
  }).format(date)
  return suffix && !COMMIT.test(suffix) ? `${label} · ${suffix}` : label
}

/** Labels for a list of versions: the time is added only where two would read the same. */
export function versionLabels(locale: Locale, versions: readonly string[]): string[] {
  const plain = versions.map((version) => versionLabel(locale, version))
  return versions.map((version, index) =>
    plain.indexOf(plain[index] ?? '') !== plain.lastIndexOf(plain[index] ?? '')
      ? versionLabel(locale, version, true)
      : (plain[index] ?? version),
  )
}

/**
 * A deck's status as its author reads it: a `pending` deck that has received nothing yet waits for
 * its first version, not for a review (spec 2026-11-30-pre-launch-ux-review, point 10).
 */
export function statusLabel(
  messages: { status: Record<DeckStatus, string>; awaitingFirstVersion: string },
  status: DeckStatus,
  received: boolean,
): string {
  return status === 'pending' && !received ? messages.awaitingFirstVersion : messages.status[status]
}
