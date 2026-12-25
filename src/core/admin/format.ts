/** French display formats for the administration. Pure functions, shared by the cells. */
import { sitePrice } from '@/core/prices'

const EMPTY = '—'

const dayFormat = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  // A calendar day has no time zone: read the UTC fields so nothing shifts.
  timeZone: 'UTC',
})

const dateTimeFormat = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Europe/Paris',
})

const decimalFormat = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 20 })

function toDate(value: unknown): Date | null {
  if (typeof value !== 'string' && typeof value !== 'number' && !(value instanceof Date))
    return null
  if (value === '') return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function join(parts: Intl.DateTimeFormatPart[]): string {
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('day')} ${part('month')} ${part('year')}`
}

/** `'2026-12-15'` → `'15 déc. 2026'`; empty or invalid → `'—'`. */
export function formatDay(value: unknown): string {
  const date = toDate(value)
  return date ? join(dayFormat.formatToParts(date)) : EMPTY
}

/** An instant in Paris time: `'25 nov. 2026, 10:42'`; empty or invalid → `'—'`. */
export function formatDateTime(value: unknown): string {
  const date = toDate(value)
  if (!date) return EMPTY
  const parts = dateTimeFormat.formatToParts(date)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${join(parts)}, ${part('hour')}:${part('minute')}`
}

/** The Paris calendar day of an instant: `'2026-11-25T23:30:00Z'` → `'26 nov. 2026'`; empty or invalid → `'—'`. */
export function formatInstantDay(value: unknown): string {
  const date = toDate(value)
  return date ? join(dateTimeFormat.formatToParts(date)) : EMPTY
}

/** `12.5` → `'12,5'`; empty or not a number → `'—'`. */
export function formatDecimal(value: unknown): string {
  if (value === null || value === undefined || value === '') return EMPTY
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) ? decimalFormat.format(number) : EMPTY
}

/**
 * An amount in cents, as the site writes it (src/core/prices.ts): `125000` → `'1 250,00 €'`
 * (`plain`: `'1 250 €'`); empty or not a whole number → `'—'`.
 */
export function formatEuros(cents: unknown): string {
  if (cents === null || cents === undefined || cents === '') return EMPTY
  const number = typeof cents === 'number' ? cents : Number(cents)
  return Number.isInteger(number) ? sitePrice(number, 'fr') : EMPTY
}

export function formatBoolean(value: unknown): 'Oui' | 'Non' {
  return value === true ? 'Oui' : 'Non'
}
