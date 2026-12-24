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

function dayNumber(day: string): number {
  const [year, month, date] = day.split('-').map(Number)
  return Date.UTC(year ?? 0, (month ?? 1) - 1, date ?? 1) / MS_PER_DAY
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
