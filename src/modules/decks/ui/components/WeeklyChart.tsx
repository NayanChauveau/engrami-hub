import type { Locale } from '@/core/i18n/locales'
import type { DeckStats } from '../../application/stats'
import { deckMessages } from '../../messages'
import { formatDate } from '../format'

const WIDTH = 600
const HEIGHT = 200
const PAD = 10
const DOT = 5

type Week = DeckStats['weeks'][number]
type Shape = 'circle' | 'square' | 'diamond'
interface Point {
  x: number
  y: number
}

/**
 * The runs of consecutive weeks that have a value, on the series' own scale (0 to its largest
 * value): a missing week ends a run, so a line never bridges it.
 */
function runs(weeks: readonly Week[], pick: (week: Week) => number | null): Point[][] {
  const values = weeks.map(pick)
  const max = Math.max(1, ...values.map((value) => value ?? 0))
  const step = (WIDTH - 2 * PAD) / Math.max(1, weeks.length - 1)
  const result: Point[][] = []
  let current: Point[] = []
  values.forEach((value, i) => {
    if (value === null) {
      current = []
      return
    }
    if (current.length === 0) result.push(current)
    current.push({ x: PAD + i * step, y: HEIGHT - PAD - (value / max) * (HEIGHT - 2 * PAD) })
  })
  return result
}

const coordinates = (run: readonly Point[]): string =>
  run.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')

/** A marker of the series' own shape (a circle, a square or a diamond), centred on `x`, `y`. */
function Marker({
  shape,
  x,
  y,
  size,
  className,
}: {
  shape: Shape
  x: number
  y: number
  size: number
  className: string
}) {
  const common = { 'data-marker': shape, className }
  if (shape === 'circle') return <circle cx={x} cy={y} r={size} {...common} />
  if (shape === 'square')
    return <rect x={x - size} y={y - size} width={2 * size} height={2 * size} {...common} />
  const reach = size * 1.3
  const corners = [
    `${x},${y - reach}`,
    `${x + reach},${y}`,
    `${x},${y + reach}`,
    `${x - reach},${y}`,
  ]
  return <polygon points={corners.join(' ')} {...common} />
}

/**
 * The 12 last weeks as a server-rendered SVG, hidden from screen readers, and the same figures as
 * one text table in a « Voir les chiffres » block (closed by default), for them and for sighted
 * readers. Follows, installs and active installs each have their own scale, theme chart colour,
 * dash pattern and marker shape, so the series differ by more than colour. A week with no value
 * breaks the line; a lone week is drawn as its series' marker. Strokes keep their pixel size when
 * the SVG scales (non-scaling stroke), and dashed lines have butt caps so the gaps stay open. The
 * weekly active average is rounded for display, as the headline is.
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
      fill: 'fill-chart-1',
      shape: 'circle' as const,
      dash: undefined,
      pick: (w: Week) => w.follows,
    },
    {
      label: labels.installs,
      stroke: 'stroke-chart-2',
      fill: 'fill-chart-2',
      shape: 'square' as const,
      dash: '8 5',
      pick: (w: Week) => w.installs,
    },
    {
      label: labels.active,
      stroke: 'stroke-chart-4',
      fill: 'fill-chart-4',
      shape: 'diamond' as const,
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
        {series.flatMap((s) =>
          runs(weeks, s.pick).map((run) => {
            const [only] = run
            return run.length === 1 && only ? (
              <Marker
                key={`${s.label}-${only.x}`}
                shape={s.shape}
                x={only.x}
                y={only.y}
                size={DOT}
                className={s.fill}
              />
            ) : (
              <polyline
                key={`${s.label}-${run[0]?.x}`}
                points={coordinates(run)}
                fill="none"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap={s.dash ? 'butt' : 'round'}
                vectorEffect="non-scaling-stroke"
                strokeDasharray={s.dash}
                className={s.stroke}
              />
            )
          }),
        )}
      </svg>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {series.map((s) => (
          <li key={s.label} className="flex items-center gap-1.5">
            <svg aria-hidden="true" viewBox="0 0 40 12" width="40" height="12" className="shrink-0">
              <line
                x1="1"
                y1="6"
                x2="39"
                y2="6"
                strokeWidth={2}
                strokeLinecap={s.dash ? 'butt' : 'round'}
                vectorEffect="non-scaling-stroke"
                strokeDasharray={s.dash}
                className={s.stroke}
              />
              <Marker shape={s.shape} x={20} y={6} size={4} className={s.fill} />
            </svg>
            {s.label}
          </li>
        ))}
      </ul>
      <details className="rounded-lg border border-border">
        <summary className="flex min-h-11 cursor-pointer items-center rounded-lg px-3 text-sm font-medium outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50">
          {t.showFigures}
        </summary>
        <div className="min-w-0 overflow-x-auto border-t border-border p-3">
          <table className="w-full text-sm">
            <caption className="sr-only">{t.chartTitle}</caption>
            <thead>
              <tr className="text-left text-muted-foreground">
                <th scope="col" className="py-1 pr-4 font-normal">
                  {t.week}
                </th>
                <th scope="col" className="py-1 pr-4 font-normal">
                  {labels.follows}
                </th>
                <th scope="col" className="py-1 pr-4 font-normal">
                  {labels.installs}
                </th>
                <th scope="col" className="py-1 font-normal">
                  {labels.active}
                </th>
              </tr>
            </thead>
            <tbody>
              {weeks.map((week) => (
                <tr key={week.start} className="border-t border-border">
                  <th scope="row" className="py-1.5 pr-4 text-left font-medium">
                    {formatDate(locale, new Date(week.start), false)}
                  </th>
                  <td className="py-1.5 pr-4 tabular-nums">{week.follows ?? t.none}</td>
                  <td className="py-1.5 pr-4 tabular-nums">{week.installs}</td>
                  <td className="py-1.5 tabular-nums">
                    {week.active === null ? t.none : Math.round(week.active)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}
