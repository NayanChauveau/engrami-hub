import { deckPagePath, encodeSegment } from './serving'

/**
 * The « Follow on Engrami » badge an author puts in their repository's README: a flat SVG in the
 * shape of a shields.io badge, served by the hub at `/badge/<handle>/<deck-id>.svg`.
 */

/** What a badge says: a published deck with its followers, or nothing about a deck. */
export type BadgeState = { kind: 'deck'; followers: number } | { kind: 'neutral' }

/**
 * The site's colours, copied from `src/styles/theme.css` (an image served alone, outside the
 * site's stylesheet, cannot read its custom properties); tests/decks.badge.test.ts keeps them equal.
 */
export const BADGE_COLOURS = Object.freeze({
  /** `--foreground`: the label's side. */
  label: '#1b1a2e',
  /** `--brand`: the call to follow. */
  brand: '#4f46e5',
  /** `--muted-foreground`: a deck the hub does not show. */
  muted: '#5b5a72',
  /** `--primary-foreground`: the text, on every side. */
  text: '#ffffff',
})

const FOLLOW = 'Follow on Engrami'

/** `/badge/<handle>/<deck-id>.svg`, its segments encoded like the deck's own addresses. */
export const badgePath = (handle: string, deckId: string): string =>
  `/badge/${encodeSegment(handle)}/${encodeSegment(deckId)}.svg`

/** `badge/<handle>/<deck-id>.svg`'s two segments, or null for any other shape. */
export function parseBadgeSegments(
  handle: string,
  file: string,
): { handle: string; deckId: string } | null {
  if (!file.endsWith('.svg')) return null
  const deckId = file.slice(0, -'.svg'.length)
  return handle && deckId ? { handle, deckId } : null
}

/**
 * The README's Markdown: the badge as an image, linking to the deck's page in `locale`, both
 * absolute on the hub's `origin`.
 */
export function badgeMarkdown(
  origin: string,
  locale: string,
  handle: string,
  deckId: string,
): string {
  const base = origin.replace(/\/+$/, '')
  return `[![${FOLLOW}](${base}${badgePath(handle, deckId)})](${base}${deckPagePath(locale, handle, deckId)})`
}

/** 12, 999, 1.2k, 12k, 1.2M: short like the other badges of a README. */
export function followersCount(count: number): string {
  const short = (value: number, unit: string) =>
    `${value < 10 ? (Math.floor(value * 10) / 10).toString() : Math.floor(value).toString()}${unit}`
  if (count < 1000) return String(count)
  if (count < 1_000_000) return short(count / 1000, 'k')
  return short(count / 1_000_000, 'M')
}

// Verdana's advance widths at 11px (units of its 2048-unit em), the font shields.io badges are
// measured in; `textLength` then fits the text to the width whatever font the reader has.
const ADVANCES: Readonly<Record<string, number>> = Object.freeze({
  ' ': 720,
  '.': 745,
  '·': 745,
  E: 1296,
  F: 1180,
  M: 1767,
  a: 1229,
  b: 1276,
  c: 1067,
  d: 1276,
  e: 1220,
  f: 720,
  g: 1276,
  h: 1296,
  i: 562,
  k: 1189,
  l: 562,
  m: 1992,
  n: 1296,
  o: 1243,
  p: 1276,
  r: 874,
  s: 1067,
  t: 807,
  u: 1296,
  v: 1189,
  w: 1675,
})
const DIGIT = 1303
const OTHER = 1300

/** The text's width in pixels, rounded up. */
export function textWidth(text: string): number {
  let units = 0
  for (const char of text) units += /\d/.test(char) ? DIGIT : (ADVANCES[char] ?? OTHER)
  return Math.ceil((units / 2048) * 11)
}

const escapeXml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

/** The two sides a badge shows (one side alone when `message` is absent). */
function sides(state: BadgeState): {
  label: string
  labelColour: string
  message?: { text: string; colour: string }
} {
  if (state.kind === 'neutral')
    return {
      label: 'Engrami',
      labelColour: BADGE_COLOURS.label,
      message: { text: 'deck unavailable', colour: BADGE_COLOURS.muted },
    }
  if (state.followers < 1) return { label: FOLLOW, labelColour: BADGE_COLOURS.brand }
  const unit = state.followers === 1 ? 'follower' : 'followers'
  return {
    label: FOLLOW,
    labelColour: BADGE_COLOURS.label,
    message: { text: `${followersCount(state.followers)} ${unit}`, colour: BADGE_COLOURS.brand },
  }
}

const PAD = 6
const HEIGHT = 20

/**
 * The badge: 20 px high, rounded, a light gradient and the text's shadow, as shields.io's « flat »
 * style. Its accessible name says the same as its text.
 */
export function badgeSvg(state: BadgeState): string {
  const { label, labelColour, message } = sides(state)
  const labelWidth = textWidth(label) + 2 * PAD
  const messageWidth = message ? textWidth(message.text) + 2 * PAD : 0
  const width = labelWidth + messageWidth
  const name = escapeXml(message ? `${label}: ${message.text}` : label)
  const text = (value: string, x: number) => {
    const length = textWidth(value) * 10
    const shown = escapeXml(value)
    return (
      `<text aria-hidden="true" x="${x * 10}" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)" textLength="${length}">${shown}</text>` +
      `<text x="${x * 10}" y="140" transform="scale(.1)" fill="${BADGE_COLOURS.text}" textLength="${length}">${shown}</text>`
    )
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${HEIGHT}" role="img" aria-label="${name}">`,
    `<title>${name}</title>`,
    '<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>',
    `<clipPath id="r"><rect width="${width}" height="${HEIGHT}" rx="3" fill="#fff"/></clipPath>`,
    '<g clip-path="url(#r)">',
    `<rect width="${labelWidth}" height="${HEIGHT}" fill="${labelColour}"/>`,
    message
      ? `<rect x="${labelWidth}" width="${messageWidth}" height="${HEIGHT}" fill="${message.colour}"/>`
      : '',
    `<rect width="${width}" height="${HEIGHT}" fill="url(#s)"/>`,
    '</g>',
    '<g text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="110">',
    text(label, labelWidth / 2),
    message ? text(message.text, labelWidth + messageWidth / 2) : '',
    '</g>',
    '</svg>',
  ].join('')
}
