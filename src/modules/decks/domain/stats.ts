export const DECK_STAT_METRICS = ['install', 'update', 'unknown', 'check', 'follows'] as const
export type DeckStatMetric = (typeof DECK_STAT_METRICS)[number]
export type FetchMetric = Exclude<DeckStatMetric, 'follows'>

export const ADDON_USER_AGENT = 'Engrami'
export const FETCH_HEADER = 'x-engrami-fetch'

const MS_PER_DAY = 86_400_000

/** Which metric a deck.json request counts as; null when it is not counted. */
export function fetchMetric(input: {
  userAgent: string | null
  fetchHeader: string | null
  ifNoneMatch: string | null
}): FetchMetric | null {
  if (input.userAgent !== ADDON_USER_AGENT) return null
  const header = (input.fetchHeader ?? '').trim().toLowerCase()
  if (header === 'apply') return null
  if (header === 'install' || header === 'update' || header === 'check') return header
  return input.ifNoneMatch === null ? 'unknown' : 'check'
}

/** Days since 1970-01-01 of a `YYYY-MM-DD` day. Throws on anything else: callers pass `utcDay` output. */
function dayNumber(day: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  const n = match
    ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / MS_PER_DAY
    : NaN
  // Date.UTC rolls an impossible date over (02-30 → 03-02): the day must come back unchanged.
  if (!Number.isFinite(n) || dayFromNumber(n) !== day) throw new Error(`Invalid day: ${day}`)
  return n
}

function dayFromNumber(n: number): string {
  return new Date(n * MS_PER_DAY).toISOString().slice(0, 10)
}

export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10)
}

export function addDays(day: string, n: number): string {
  return dayFromNumber(dayNumber(day) + n)
}

/** The Monday of the week the day falls in. */
export function weekStart(day: string): string {
  const n = dayNumber(day)
  // 1970-01-01 was a Thursday; (n + 3) mod 7 is 0 on Mondays.
  return dayFromNumber(n - ((((n + 3) % 7) + 7) % 7))
}

export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from)
}
