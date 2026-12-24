import type { Locale } from '@/core/i18n/locales'
import type { DeckStats } from '../../application/stats'
import { deckMessages } from '../../messages'

const WIDTH = 600
const HEIGHT = 200
const PAD = 10

type Week = DeckStats['weeks'][number]

/** The polyline of one series, on its own scale (0 to its largest value); a null point is skipped. */
function points(weeks: readonly Week[], pick: (week: Week) => number | null): string {
  const values = weeks.map(pick)
  const max = Math.max(1, ...values.map((value) => value ?? 0))
  const step = (WIDTH - 2 * PAD) / Math.max(1, weeks.length - 1)
  return values
    .flatMap((value, i) =>
      value === null
        ? []
        : [
            `${(PAD + i * step).toFixed(1)},${(HEIGHT - PAD - (value / max) * (HEIGHT - 2 * PAD)).toFixed(1)}`,
          ],
    )
    .join(' ')
}

/**
 * The 12 last weeks as a server-rendered SVG, hidden from screen readers, and the same figures as
 * a text table for them. Follows, installs and active installs each have their own scale, theme
 * chart colour and dash pattern, so the lines differ by more than colour. Strokes keep their
 * pixel size when the SVG scales (non-scaling stroke), and dashed lines have butt caps so the gaps
 * stay open. The weekly active average is rounded for display, as the headline is.
 */
export function WeeklyChart({
  locale,
  weeks,
  labels,
}: {
  locale: Locale
  weeks: readonly Week[]
  labels: { follows: string; installs: string; active: string }
}) {
  const t = deckMessages[locale].deck.stats
  const series = [
    {
      label: labels.follows,
      stroke: 'stroke-chart-1',
      dash: undefined,
      pick: (w: Week) => w.follows,
    },
    {
      label: labels.installs,
      stroke: 'stroke-chart-2',
      dash: '8 5',
      pick: (w: Week) => w.installs,
    },
    {
      label: labels.active,
      stroke: 'stroke-chart-4',
      dash: '2 4',
      pick: (w: Week) => (w.active === null ? null : Math.round(w.active)),
    },
  ]
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 className="text-sm font-semibold">{t.chartTitle}</h3>
      <p className="text-xs text-muted-foreground">{t.chartCaption}</p>
      <svg
        aria-hidden="true"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        width="100%"
        className="h-auto max-w-full rounded-md border border-border"
      >
        {series.map((s) => (
          <polyline
            key={s.label}
            points={points(weeks, s.pick)}
            fill="none"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap={s.dash ? 'butt' : 'round'}
            vectorEffect="non-scaling-stroke"
            strokeDasharray={s.dash}
            className={s.stroke}
          />
        ))}
      </svg>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {series.map((s) => (
          <li key={s.label} className="flex items-center gap-1.5">
            <svg aria-hidden="true" viewBox="0 0 40 4" width="40" height="4" className="shrink-0">
              <line
                x1="1"
                y1="2"
                x2="39"
                y2="2"
                strokeWidth={2}
                strokeLinecap={s.dash ? 'butt' : 'round'}
                vectorEffect="non-scaling-stroke"
                strokeDasharray={s.dash}
                className={s.stroke}
              />
            </svg>
            {s.label}
          </li>
        ))}
      </ul>
      {/* The wrapper clips: a table keeps its content width whatever its own size. */}
      <div className="sr-only">
        <table>
          <caption>{t.chartTitle}</caption>
          <thead>
            <tr>
              <th scope="col">{t.week}</th>
              <th scope="col">{labels.follows}</th>
              <th scope="col">{labels.installs}</th>
              <th scope="col">{labels.active}</th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week.start}>
                <th scope="row">{week.start}</th>
                <td>{week.follows ?? t.none}</td>
                <td>{week.installs}</td>
                <td>{week.active === null ? t.none : Math.round(week.active)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
