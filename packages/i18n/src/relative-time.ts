const DAY_MS = 24 * 60 * 60 * 1000

/**
 * When something served last, as « Aujourd’hui », « Il y a 3 jours », « Il y a 2 semaines »: days,
 * then weeks, months and years, in the given language, first letter in capitals. One version for
 * the site and the app (a session's last use on Mon compte and on Appareils).
 */
export function lastUsedText(lastUsedAt: Date, now: Date, locale: string): string {
  const days = Math.max(0, Math.floor((now.getTime() - lastUsedAt.getTime()) / DAY_MS))
  const words = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  const text =
    days < 7
      ? words.format(-days, 'day')
      : days < 30
        ? words.format(-Math.floor(days / 7), 'week')
        : days < 365
          ? words.format(-Math.floor(days / 30), 'month')
          : words.format(-Math.floor(days / 365), 'year')
  return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1)
}
