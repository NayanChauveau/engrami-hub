import type { Locale } from '@/core/i18n/locales'
import type { DeckStats } from '../application/stats'
import { catalogueMessages } from '../catalogue-messages'
import { deckMessages } from '../messages'
import { Section } from './components/Section'
import { WeeklyChart } from './components/WeeklyChart'
import { formatAverage, languageName } from './format'

interface Totals {
  installs: number
  updates: number
  unknown: number
}

function Figure({
  label,
  help,
  children,
}: {
  label: string
  help?: string
  children: string | number
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="flex flex-col gap-0.5">
        <span className="text-xl font-semibold tabular-nums">{children}</span>
        {help && <span className="text-xs text-muted-foreground">{help}</span>}
      </dd>
    </div>
  )
}

/** One period's installs, updates and unknown-version downloads. */
function Period({ title, totals, locale }: { title: string; totals: Totals; locale: Locale }) {
  const t = deckMessages[locale].deck.stats
  return (
    <div role="group" aria-label={title} className="flex min-w-0 flex-col gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Figure label={t.installs}>{totals.installs}</Figure>
        <Figure label={t.updates}>{totals.updates}</Figure>
        <Figure label={t.unknown} help={t.unknownHelp}>
          {totals.unknown}
        </Figure>
      </dl>
    </div>
  )
}

/**
 * The author's « Statistiques » of a deck: followers now, the reviews, installs and updates for
 * the last 30 days and since the start, the active installs (one 7-day estimate), the 12-week
 * chart and the per-edition table. Installs and active installs are the author's alone.
 */
export function DeckStatsSection({ locale, stats }: { locale: Locale; stats: DeckStats }) {
  const t = deckMessages[locale].deck.stats
  const ratings = catalogueMessages[locale].ratings
  return (
    <Section id="deck-stats" title={t.title}>
      <div className="flex min-w-0 flex-col gap-6">
        <div data-testid="deck-stats-figures" className="flex min-w-0 flex-col gap-5">
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Figure label={t.followers} help={t.followersHelp}>
              {stats.followers}
            </Figure>
            <Figure label={t.reviews}>
              {stats.rating
                ? ratings.summary(formatAverage(locale, stats.rating.average), stats.rating.count)
                : ratings.none}
            </Figure>
            <Figure label={t.active} help={t.activeHelp}>
              {stats.active ?? t.none}
            </Figure>
          </dl>
          <Period title={t.last30} totals={stats.last30} locale={locale} />
          <Period title={t.allTime} totals={stats.allTime} locale={locale} />
        </div>
        <WeeklyChart
          locale={locale}
          weeks={stats.weeks}
          labels={{ follows: t.chartFollows, installs: t.installs, active: t.active }}
        />
        <div className="min-w-0 overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="mb-2 text-left text-sm font-semibold">{t.byEdition}</caption>
            <thead>
              <tr className="text-left text-muted-foreground">
                <th scope="col" className="py-1 pr-4 font-normal">
                  <span className="sr-only">{t.edition}</span>
                </th>
                <th scope="col" className="py-1 pr-4 font-normal">
                  {t.installs}
                </th>
                <th scope="col" className="py-1 font-normal">
                  {t.followers}
                </th>
              </tr>
            </thead>
            <tbody>
              {stats.editions.map((edition) => (
                <tr key={edition.code} className="border-t border-border">
                  <th scope="row" className="py-1.5 pr-4 text-left font-medium">
                    {languageName(locale, edition.code)}
                  </th>
                  <td className="py-1.5 pr-4 tabular-nums">{edition.installs}</td>
                  <td className="py-1.5 tabular-nums">{edition.follows}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Section>
  )
}
