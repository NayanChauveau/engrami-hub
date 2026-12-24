import type { Locale } from '@/core/i18n/locales'
import { catalogueMessages } from '../catalogue-messages'

/** A rating as five stars, announced as « 4 sur 5 ». */
export function RatingStars({ locale, stars }: { locale: Locale; stars: number }) {
  const t = catalogueMessages[locale].ratings
  return (
    <span role="img" aria-label={t.stars(stars)} className="inline-flex text-base leading-none">
      {[1, 2, 3, 4, 5].map((n) => (
        <span
          key={n}
          aria-hidden="true"
          className={n <= stars ? 'text-brand' : 'text-border-strong'}
        >
          ★
        </span>
      ))}
    </span>
  )
}
