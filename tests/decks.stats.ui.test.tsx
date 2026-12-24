import './support/dom'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { cleanup, render, screen, within } from '@testing-library/react/pure'
import { summarizeDeck } from '../src/modules/decks/application/author-space'
import type { DeckStats } from '../src/modules/decks/application/stats'
import type { DeckId } from '../src/modules/decks/domain/handle'
import type { Deck } from '../src/modules/decks/domain/model'
import { AuthorDeckView } from '../src/modules/decks/ui/AuthorDeckView'
import { DeckStatsSection } from '../src/modules/decks/ui/DeckStatsSection'

// The author's « Statistiques » section: figures, reviews, the 12-week chart and its table.

afterEach(cleanup)

const weeks = (): DeckStats['weeks'] =>
  Array.from({ length: 12 }, (_, i) => ({
    // Twelve Mondays, oldest first.
    start: new Date(Date.UTC(2026, 9, 5 + 7 * i)).toISOString().slice(0, 10),
    follows: i === 0 ? null : i,
    installs: i * 2,
    active: i === 11 ? null : i + 0.6,
  }))

const sample: DeckStats = {
  followers: 5,
  rating: { average: 4.25, count: 12 },
  active: 21,
  last30: { installs: 3, updates: 2, unknown: 7 },
  allTime: { installs: 40, updates: 9, unknown: 11, since: '2026-09-01' },
  weeks: weeks(),
  editions: [
    { code: 'en', installs: 25, follows: 4 },
    { code: 'fr', installs: 15, follows: 6 },
  ],
}

void test('statistics: totals for 30 days and since the start, the estimate labelled as such', () => {
  render(<DeckStatsSection locale="fr" stats={sample} />)
  const section = screen.getByRole('region', { name: 'Statistiques' })
  const figures = within(section).getByTestId('deck-stats-figures')
  // The estimate is shown once among the figures (the legend and the table header repeat the name).
  assert.equal(within(figures).getAllByText('Installations actives (estimation)').length, 1)
  assert.ok(within(figures).getByText('21'))
  assert.equal(within(section).getAllByText('Version inconnue de l’extension').length, 2)
  assert.ok(within(figures).getByText('30 derniers jours'))
  assert.ok(within(figures).getByText('Depuis le début'))
  // Installs and unknown are separate figures: installs 3 and unknown 7, nowhere « 10 ».
  assert.ok(within(figures).getByText('3'))
  assert.ok(within(figures).getByText('7'))
  assert.equal(within(figures).queryByText('10'), null)
  assert.ok(within(figures).getByText('Suivis'))
  assert.ok(within(figures).getByText('5'))
})

void test('statistics: the reviews’ average and count, or « Pas encore d’avis. »', () => {
  const { unmount } = render(<DeckStatsSection locale="fr" stats={sample} />)
  assert.ok(screen.getByText('4,3 sur 5 · 12 avis'))
  unmount()
  render(<DeckStatsSection locale="fr" stats={{ ...sample, rating: null }} />)
  assert.ok(screen.getByText('Pas encore d’avis.'))
  assert.equal(screen.queryByText(/sur 5/), null)
})

void test('statistics: the chart is hidden from screen readers, a 12-row table says the same', () => {
  const { container } = render(<DeckStatsSection locale="fr" stats={sample} />)
  assert.equal(container.querySelector('svg')?.getAttribute('aria-hidden'), 'true')
  const table = screen.getByRole('table', { name: /12 dernières semaines/ })
  const rows = table.querySelectorAll('tbody tr')
  assert.equal(rows.length, 12)
  // The first week has no follows, the last one no active estimate: « — ».
  assert.ok(within(rows[0] as HTMLElement).getByText('—'))
  assert.ok(within(rows[11] as HTMLElement).getByText('—'))
  // The weekly active average is rounded for display (0.6 → 1).
  assert.ok(within(rows[0] as HTMLElement).getByText('1'))
  assert.equal(table.textContent.includes('.6'), false)
})

void test('statistics: per edition, installs and follows, named by language', () => {
  render(<DeckStatsSection locale="fr" stats={sample} />)
  const table = screen.getByRole('table', { name: 'Par édition' })
  const rows = [...table.querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('th, td')].map((cell) => cell.textContent),
  )
  assert.deepEqual(rows, [
    ['anglais', '25', '4'],
    ['français', '15', '6'],
  ])
})

void test('statistics in English', () => {
  render(<DeckStatsSection locale="en" stats={sample} />)
  const section = screen.getByRole('region', { name: 'Statistics' })
  const figures = within(section).getByTestId('deck-stats-figures')
  assert.ok(within(figures).getByText('Last 30 days'))
  assert.ok(within(figures).getByText('Since the start'))
  assert.ok(within(figures).getByText('Followers'))
  assert.ok(within(figures).getByText('Active installs (estimate)'))
  assert.ok(within(figures).getByText('4.3 out of 5 · 12 reviews'))
  assert.ok(within(section).getByRole('table', { name: /Last 12 weeks/ }))
  assert.ok(within(section).getByRole('table', { name: 'By edition' }))
  assert.equal(within(section).getAllByText('Unknown add-on version').length, 2)
})

void test('the author deck page shows no statistics without stats', () => {
  const deck: Deck = {
    id: 5,
    authorId: 1,
    deckId: 'verbs' as DeckId,
    status: 'approved',
    approvedAt: null,
    hiddenReason: null,
    tokenLastUsedAt: null,
  }
  const props = {
    locale: 'fr' as const,
    origin: 'https://hub.example',
    handle: 'alice',
    deck,
    summary: summarizeDeck(deck, [], 'fr'),
    editions: [],
    regenerate: async () => ({ ok: true as const, token: `enk_${'A'.repeat(43)}` }),
    revoke: async () => ({ ok: true as const }),
  }
  const { unmount } = render(<AuthorDeckView {...props} />)
  assert.equal(screen.queryByRole('region', { name: 'Statistiques' }), null)
  unmount()
  render(<AuthorDeckView {...props} stats={sample} />)
  assert.ok(screen.getByRole('region', { name: 'Statistiques' }))
})

void test('statistics: the three series differ by dash pattern too, and the legend repeats it', () => {
  const { container } = render(<DeckStatsSection locale="fr" stats={sample} />)
  const lines = [...container.querySelectorAll('svg > polyline')]
  assert.deepEqual(
    lines.map((line) => line.getAttribute('stroke-dasharray')),
    [null, '8 5', '2 4'],
  )
  const swatches = [...container.querySelectorAll('ul svg line')]
  assert.deepEqual(
    swatches.map((line) => line.getAttribute('stroke-dasharray')),
    [null, '8 5', '2 4'],
  )
  assert.deepEqual(
    swatches.map((line) => line.getAttribute('class')),
    lines.map((line) => line.getAttribute('class')),
  )
})

void test('statistics: the chart’s follows are named apart from the headline followers', () => {
  render(<DeckStatsSection locale="fr" stats={sample} />)
  const table = screen.getByRole('table', { name: /12 dernières semaines/ })
  assert.ok(within(table).getByRole('columnheader', { name: 'Suivis des éditions' }))
  assert.equal(within(table).queryByRole('columnheader', { name: 'Suivis' }), null)
  const figures = screen.getByTestId('deck-stats-figures')
  assert.ok(within(figures).getByText('Suivis'))
})

void test('statistics: dashed series keep open gaps in screen pixels, wider than the stroke', () => {
  const { container } = render(<DeckStatsSection locale="fr" stats={sample} />)
  const strokes = [...container.querySelectorAll('svg > polyline, ul svg line')]
  assert.equal(strokes.length, 6)
  for (const stroke of strokes) {
    assert.equal(stroke.getAttribute('vector-effect'), 'non-scaling-stroke')
    const dash = stroke.getAttribute('stroke-dasharray')
    if (dash === null) continue
    assert.equal(stroke.getAttribute('stroke-linecap'), 'butt')
    const [, gap] = dash.split(' ').map(Number)
    assert.ok(gap !== undefined && gap >= Number(stroke.getAttribute('stroke-width')))
  }
  // A swatch shows at least two dash periods of the longest pattern.
  const swatch = container.querySelector('ul svg')
  const period = 8 + 5
  assert.ok(Number(swatch?.getAttribute('width')) >= 2 * period)
})
