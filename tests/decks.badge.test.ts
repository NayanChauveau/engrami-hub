import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { BADGE_CACHE, createBadgeRoute } from '../src/modules/decks/adapters/http/badge-route'
import { deckBadge } from '../src/modules/decks/application/badge'
import {
  BADGE_COLOURS,
  badgeMarkdown,
  badgePath,
  badgeSvg,
  followersCount,
  parseBadgeSegments,
  textWidth,
  type BadgeState,
} from '../src/modules/decks/domain/badge'
import type { DeckStatus } from '../src/modules/decks/domain/status'

// The « Follow on Engrami » badge of a deck's README: its drawing, what it may say about a deck
// (only what the catalogue shows), and its route, which always answers an image.

void test('the badge says its followers, singular from one, and nothing below one', () => {
  const many = badgeSvg({ kind: 'deck', followers: 1234 })
  assert.match(
    many,
    /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="\d+" height="20" role="img"/,
  )
  assert.ok(many.includes('aria-label="Follow on Engrami: 1.2k followers"'))
  assert.ok(many.includes('<title>Follow on Engrami: 1.2k followers</title>'))
  assert.ok(many.includes(`fill="${BADGE_COLOURS.brand}"`))
  assert.ok(badgeSvg({ kind: 'deck', followers: 1 }).includes('>1 follower<'))
  const none = badgeSvg({ kind: 'deck', followers: 0 })
  assert.ok(none.includes('aria-label="Follow on Engrami"'))
  assert.ok(!none.includes('follower'), 'no « 0 followers »')
})

void test('the neutral badge names no deck and no count', () => {
  const neutral = badgeSvg({ kind: 'neutral' })
  assert.ok(neutral.includes('aria-label="Engrami: deck unavailable"'))
  assert.ok(neutral.includes(`fill="${BADGE_COLOURS.muted}"`))
  assert.ok(!/\d+ followers?/.test(neutral))
})

void test('the badge is as wide as its texts, with the same padding on each side', () => {
  const width = (svg: string) => Number(/width="(\d+)"/.exec(svg)?.[1])
  const label = textWidth('Follow on Engrami') + 12
  assert.equal(width(badgeSvg({ kind: 'deck', followers: 0 })), label)
  assert.equal(
    width(badgeSvg({ kind: 'deck', followers: 12 })),
    label + textWidth('12 followers') + 12,
  )
  assert.ok(textWidth('999 followers') > textWidth('12 followers'))
})

void test('counts are short like the other badges of a README', () => {
  const cases: [number, string][] = [
    [0, '0'],
    [12, '12'],
    [999, '999'],
    [1000, '1k'],
    [1299, '1.2k'],
    [12_345, '12k'],
    [999_999, '999k'],
    [1_250_000, '1.2M'],
  ]
  for (const [count, shown] of cases) assert.equal(followersCount(count), shown, String(count))
})

void test('the colours are the site’s own, as theme.css gives them', () => {
  const theme = readFileSync('src/styles/theme.css', 'utf8')
  const token = (name: string) =>
    new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(theme)?.[1]?.toLowerCase()
  assert.equal(BADGE_COLOURS.label, token('foreground'))
  assert.equal(BADGE_COLOURS.brand, token('brand'))
  assert.equal(BADGE_COLOURS.muted, token('muted-foreground'))
  assert.equal(BADGE_COLOURS.text, token('primary-foreground'))
})

void test('the README snippet: the badge as an image linking to the deck’s page', () => {
  assert.equal(badgePath('alice', 'verbs'), '/badge/alice/verbs.svg')
  assert.equal(
    badgeMarkdown('https://hub.example/', 'en', 'alice', 'verbs'),
    '[![Follow on Engrami](https://hub.example/badge/alice/verbs.svg)](https://hub.example/en/d/alice/verbs)',
  )
  assert.deepEqual(parseBadgeSegments('alice', 'verbs.svg'), { handle: 'alice', deckId: 'verbs' })
  assert.equal(parseBadgeSegments('alice', 'verbs'), null)
  assert.equal(parseBadgeSegments('alice', '.svg'), null)
})

/** A catalogue store over one deck; `reads` lists what was asked. */
function store(status: DeckStatus | null, followers = 7) {
  const reads: string[] = []
  return {
    reads,
    store: {
      deck: async (handle: string, deckId: string) => {
        reads.push(`deck ${handle}/${deckId}`)
        return status === null ? null : { id: 1, status, customerId: 2 }
      },
      followers: async () => {
        reads.push('followers')
        return followers
      },
    },
  }
}

void test('only an approved deck shows its followers; pending, hidden and unknown are neutral', async () => {
  assert.deepEqual(await deckBadge(store('approved').store, 'alice', 'verbs'), {
    kind: 'deck',
    followers: 7,
  })
  for (const status of ['pending', 'hidden', null] as const) {
    const { store: one, reads } = store(status)
    assert.deepEqual(await deckBadge(one, 'alice', 'verbs'), { kind: 'neutral' }, String(status))
    assert.deepEqual(reads, ['deck alice/verbs'], 'no count read')
  }
})

void test('an address that is not a handle and a deck id reads nothing', async () => {
  for (const [handle, deckId] of [
    ['Alice', 'verbs'],
    ['al', 'verbs'],
    ['alice', 'Verbs'],
    ['alice', 'a b'],
    ['alice', 'x'.repeat(101)],
  ] as const) {
    const { store: one, reads } = store('approved')
    assert.deepEqual(
      await deckBadge(one, handle, deckId),
      { kind: 'neutral' },
      `${handle}/${deckId}`,
    )
    assert.deepEqual(reads, [])
  }
})

const request = new Request('https://hub.example/badge/alice/verbs.svg')
const params = (handle: string, deck: string) => ({ params: Promise.resolve({ handle, deck }) })

function route(lookup: (handle: string, deckId: string) => Promise<BadgeState>, blocked = false) {
  const errors: unknown[] = []
  const badge = createBadgeRoute({
    blocked: async () => blocked,
    lookup,
    onError: (error) => errors.push(error),
  })
  return { badge, errors }
}

void test('a published deck’s badge is an SVG cached an hour, as camo relays it', async () => {
  const seen: string[] = []
  const { badge } = route(async (handle, deckId) => {
    seen.push(`${handle}/${deckId}`)
    return { kind: 'deck', followers: 3 }
  })
  const answer = await badge(request, params('alice', 'verbs.svg'))
  assert.equal(answer.status, 200)
  assert.equal(answer.headers.get('content-type'), 'image/svg+xml; charset=utf-8')
  assert.equal(answer.headers.get('cache-control'), BADGE_CACHE.deck)
  assert.equal(answer.headers.get('x-content-type-options'), 'nosniff')
  assert.ok((await answer.text()).includes('3 followers'))
  assert.deepEqual(seen, ['alice/verbs'])
})

void test('an unknown deck, a malformed address, the maintenance and a failure all draw the neutral badge', async () => {
  const neutral = badgeSvg({ kind: 'neutral' })
  const unknown = route(async () => ({ kind: 'neutral' }))
  const missing = await unknown.badge(request, params('alice', 'nothing.svg'))
  assert.equal(missing.status, 200)
  assert.equal(missing.headers.get('cache-control'), BADGE_CACHE.neutral)
  assert.equal(await missing.text(), neutral)

  const never = route(async () => assert.fail('no lookup for a malformed address'))
  const malformed = await never.badge(request, params('alice', 'verbs.png'))
  assert.equal(malformed.status, 200)
  assert.equal(await malformed.text(), neutral)

  const closed = route(async () => assert.fail('nothing read during the maintenance'), true)
  const maintenance = await closed.badge(request, params('alice', 'verbs.svg'))
  assert.equal(maintenance.status, 200)
  assert.equal(maintenance.headers.get('cache-control'), BADGE_CACHE.failed)
  assert.equal(await maintenance.text(), neutral)

  const failing = route(async () => {
    throw new Error('database down')
  })
  const failed = await failing.badge(request, params('alice', 'verbs.svg'))
  assert.equal(failed.status, 200, 'never a 500 in a README')
  assert.equal(failed.headers.get('cache-control'), BADGE_CACHE.failed)
  assert.equal(await failed.text(), neutral)
  assert.equal(failing.errors.length, 1, 'the failure is reported')
})
