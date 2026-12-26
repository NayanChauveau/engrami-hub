import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  CATALOGUE_PAGE_SIZE,
  CATALOGUE_SORTS,
  MAX_TAG_FILTERS,
  SEARCH_CAP,
  catalogue,
  recentDecks,
  tagPage,
  type CatalogueDeps,
} from '../src/modules/decks/application/catalogue'
import type {
  CatalogueIndex,
  CatalogueQuery,
  CatalogueRow,
  IndexPage,
} from '../src/modules/decks/application/catalogue-index'
import type { Tag } from '../src/modules/decks/application/ports'
import { encodeCursor } from '../src/modules/decks/domain/ranking'
import type { TagSlug } from '../src/modules/decks/domain/tags'
import { present } from './support/present'

const slug = (value: string) => value as TagSlug

const row = (over: Partial<CatalogueRow> = {}): CatalogueRow => ({
  deck: 1,
  handle: 'alice',
  deckId: 'verbs',
  name: 'Verbs',
  description: 'English',
  icon: '📘',
  license: null,
  homepage: null,
  editions: [
    {
      code: 'en',
      name: 'Verbs',
      description: 'English',
      icon: '📘',
      languages: ['en'],
      notes: 120,
    },
    {
      code: 'fr',
      name: 'Verbes',
      description: 'Français',
      icon: null,
      languages: ['fr', 'en'],
      notes: 80,
    },
  ],
  languages: ['en', 'fr'],
  tags: [slug('grammar'), slug('verbs')],
  tagLabels: ['Grammar', 'Verbs'],
  notes: 120,
  size: 1000,
  followers: 3,
  activeFollowers: 1,
  rating: null,
  ratingBayes: 3,
  createdAt: new Date('2026-11-01T10:00:00Z'),
  updatedAt: new Date('2026-11-26T10:00:00Z'),
  score: 1,
  authorDeleted: false,
  ...over,
})

const TAGS: Record<string, { tag: Tag } | undefined> = {}
const tag = (value: string, over: Partial<Tag> = {}): Tag => ({
  id: 1,
  slug: slug(value),
  label: value,
  bannedAt: null,
  ...over,
})
TAGS['jlpt-n5'] = { tag: tag('jlpt-n5', { label: 'JLPT N5' }) }
TAGS['n5'] = { tag: tag('jlpt-n5', { label: 'JLPT N5' }) } // merged into jlpt-n5
TAGS['spam'] = { tag: tag('spam', { bannedAt: new Date('2026-11-01T00:00:00Z') }) }
TAGS['verbs'] = { tag: tag('verbs') }

function fake(over: Partial<IndexPage> = {}) {
  const calls: CatalogueQuery[] = []
  const log: string[] = []
  const index = {
    async query(input: CatalogueQuery): Promise<IndexPage> {
      calls.push(input)
      return { rows: [row()], total: 41, next: { deck: 9, value: 5 }, previous: null, ...over }
    },
    async topTags(limit: number) {
      log.push(`topTags:${limit}`)
      return [{ slug: slug('verbs'), label: 'Verbs', decks: 4, followers: 9 }]
    },
    async tagInfo(value: TagSlug) {
      log.push(`tagInfo:${value}`)
      return { slug: value, label: value, decks: 2, followers: 3 }
    },
    async languages() {
      log.push('languages')
      return ['en', 'fr']
    },
  } as unknown as CatalogueIndex
  const deps = {
    index,
    tags: { resolve: async (value: TagSlug) => TAGS[value]?.tag ?? null },
    origin: 'https://hub.test',
  } as unknown as CatalogueDeps
  return { deps, calls, log }
}

const base = { q: undefined, lang: undefined, locale: 'fr' } as const

void test('catalogue: defaults are the first page by relevance, 20 decks', async () => {
  const { deps, calls } = fake()
  const result = await catalogue(deps, base)
  assert.deepEqual(calls, [
    {
      text: '',
      tags: [],
      languages: [],
      license: null,
      size: null,
      sort: 'relevant',
      after: null,
      before: null,
      limit: CATALOGUE_PAGE_SIZE,
    },
  ])
  assert.equal(CATALOGUE_PAGE_SIZE, 20)
  assert.equal(result.sort, 'relevant')
  assert.equal(result.total, 41)
  assert.deepEqual(result.languages, ['en', 'fr'])
  assert.equal(present(result.topTags[0]).slug, 'verbs')
  assert.equal(result.previous, null)
  assert.equal(result.next, encodeCursor('relevant', { deck: 9, value: 5 }))
})

void test('catalogue: the cards show the edition of the visitor, with tags and followers', async () => {
  const { deps } = fake()
  const fr = present((await catalogue(deps, base)).decks[0])
  assert.deepEqual(
    { name: fr.name, description: fr.description, languages: fr.languages, notes: fr.notes },
    { name: 'Verbes', description: 'Français', languages: ['fr', 'en'], notes: 80 },
  )
  assert.equal(fr.icon, null)
  assert.equal(fr.followers, 3)
  assert.deepEqual(fr.tags, [
    { slug: 'grammar', label: 'Grammar' },
    { slug: 'verbs', label: 'Verbs' },
  ])
  assert.deepEqual(fr.editions, ['en', 'fr'])
  assert.equal(fr.href, '/fr/d/alice/verbs')
  assert.equal(fr.handle, 'alice')
  const en = present((await catalogue(deps, { ...base, locale: 'en' })).decks[0])
  assert.deepEqual([en.name, en.icon, en.notes], ['Verbs', '📘', 120])
  // A visitor with no edition in their language sees the first by code.
  const de = present((await catalogue(deps, { ...base, locale: 'de' })).decks[0])
  assert.deepEqual([de.name, de.icon], ['Verbs', '📘'])
})

void test('catalogue: text trimmed and capped; language, license and size checked', async () => {
  const { deps, calls } = fake()
  await catalogue(deps, {
    q: `  Verbes IRRÉGULIERS ${'x'.repeat(300)}`,
    lang: 'FR',
    license: ' CC-BY-4.0 ',
    size: 'large',
    locale: 'fr',
  })
  const first = present(calls[0])
  assert.equal(first.text.startsWith('Verbes IRRÉGULIERS x'), true)
  assert.equal(first.text.length <= 100, true)
  assert.deepEqual(first.languages, ['fr'])
  assert.equal(first.license, 'CC-BY-4.0')
  assert.equal(first.size, 'large')
  await catalogue(deps, { ...base, lang: 'x"; drop', license: '   ', size: 'huge' })
  const second = present(calls[1])
  assert.deepEqual([second.languages, second.license, second.size], [[], null, null])
})

void test('catalogue: an unknown sort is relevance; every known sort is kept', async () => {
  assert.deepEqual(
    [...CATALOGUE_SORTS],
    ['relevant', 'followers', 'rating', 'newest', 'updated', 'name', 'size'],
  )
  const { deps, calls } = fake()
  for (const sort of CATALOGUE_SORTS) {
    const result = await catalogue(deps, { ...base, sort })
    assert.equal(result.sort, sort)
    assert.equal(present(calls.at(-1)).sort, sort)
  }
  for (const odd of ['NAME', 'popular', '', "name'; drop", 'updated ', 'notes']) {
    const result = await catalogue(deps, { ...base, sort: odd })
    assert.equal(result.sort, 'relevant', odd)
  }
})

void test('catalogue: cursors are read for the sort; an invalid one is the first page', async () => {
  const { deps, calls } = fake()
  const key = { deck: 7, value: 12 }
  await catalogue(deps, { ...base, sort: 'followers', after: encodeCursor('followers', key) })
  assert.deepEqual([present(calls[0]).after, present(calls[0]).before], [key, null])
  await catalogue(deps, { ...base, sort: 'followers', before: encodeCursor('followers', key) })
  assert.deepEqual([present(calls[1]).after, present(calls[1]).before], [null, key])
  // From another sort, malformed, or both at once (after wins).
  await catalogue(deps, { ...base, sort: 'rating', after: encodeCursor('followers', key) })
  assert.deepEqual([present(calls[2]).after, present(calls[2]).before], [null, null])
  await catalogue(deps, { ...base, after: '!!not-base64!!', before: 'zzz' })
  assert.deepEqual([present(calls[3]).after, present(calls[3]).before], [null, null])
  await catalogue(deps, {
    ...base,
    sort: 'followers',
    after: encodeCursor('followers', key),
    before: encodeCursor('followers', { deck: 1, value: 1 }),
  })
  assert.deepEqual([present(calls[4]).after, present(calls[4]).before], [key, null])
  // The page gives cursors back as text for the links.
  const { deps: other } = fake({ previous: key, next: null })
  const page = await catalogue(other, { ...base, sort: 'followers' })
  assert.equal(page.previous, encodeCursor('followers', key))
  assert.equal(page.next, null)
})

void test('catalogue: tag filters are slugs, merged tags resolve, invalid ones drop, at most 5', async () => {
  const { deps, calls } = fake()
  await catalogue(deps, { ...base, tags: ['Verbs', 'n5', 'jlpt-n5', '!!', 'unknown-one'] })
  assert.deepEqual(present(calls[0]).tags, ['verbs', 'jlpt-n5', 'unknown-one'])
  await catalogue(deps, { ...base, tags: 'verbs' })
  assert.deepEqual(present(calls[1]).tags, ['verbs'])
  assert.equal(MAX_TAG_FILTERS, 5)
  await catalogue(deps, { ...base, tags: ['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7'] })
  assert.deepEqual(present(calls[2]).tags, ['a1', 'b2', 'c3', 'd4', 'e5'])
  const page = await catalogue(deps, { ...base, tags: ['n5'] })
  assert.deepEqual(page.tags, ['jlpt-n5'])
})

void test('catalogue: a text search above the cap says so', async () => {
  const many = fake({ total: SEARCH_CAP + 1 })
  assert.equal((await catalogue(many.deps, { ...base, q: 'verbes' })).capped, true)
  assert.equal((await catalogue(many.deps, base)).capped, false)
  const lots = fake({ total: 'many' })
  assert.equal((await catalogue(lots.deps, { ...base, q: 'verbes' })).capped, true)
  const few = fake({ total: SEARCH_CAP })
  assert.equal((await catalogue(few.deps, { ...base, q: 'verbes' })).capped, false)
  // Near spellings past the cap (the typo fallback): not counted further, capped.
  const near = fake({ total: 'over-cap' })
  const nearPage = await catalogue(near.deps, { ...base, q: 'verbse' })
  assert.equal(nearPage.capped, true)
  assert.equal(nearPage.total, 'over-cap')
})

void test('tag page: filters on the tag, redirects a merged slug, misses banned and unknown', async () => {
  const { deps, calls } = fake()
  const found = await tagPage(deps, {
    slug: 'verbs',
    ...base,
    lang: 'en',
    tags: ['jlpt-n5', 'verbs'],
  })
  assert.deepEqual(present(calls[0]).tags, ['verbs', 'jlpt-n5'])
  assert.deepEqual(present(calls[0]).languages, ['en'])
  assert.ok(found.kind === 'tag')
  assert.equal(found.tag.label, 'verbs')
  assert.deepEqual(found.page.tags, ['verbs', 'jlpt-n5'])
  assert.deepEqual(await tagPage(deps, { slug: 'n5', ...base }), {
    kind: 'redirect',
    slug: 'jlpt-n5',
  })
  assert.deepEqual(await tagPage(deps, { slug: 'N5', ...base }), {
    kind: 'redirect',
    slug: 'jlpt-n5',
  })
  assert.deepEqual(await tagPage(deps, { slug: 'spam', ...base }), { kind: 'missing' })
  assert.deepEqual(await tagPage(deps, { slug: 'nope', ...base }), { kind: 'missing' })
  assert.deepEqual(await tagPage(deps, { slug: '!!', ...base }), { kind: 'missing' })
  assert.equal(calls.length, 1)
})

void test('recent decks: the newest first, one query, cards in the visitor’s language', async () => {
  const { deps, calls, log } = fake()
  const decks = await recentDecks(deps, { locale: 'en', limit: 6 })
  assert.deepEqual(calls, [
    {
      text: '',
      tags: [],
      languages: [],
      license: null,
      size: null,
      sort: 'updated',
      after: null,
      before: null,
      limit: 6,
    },
  ])
  assert.deepEqual(log, [])
  const card = present(decks[0])
  assert.deepEqual(
    { name: card.name, href: card.href, notes: card.notes, icon: card.icon },
    { name: 'Verbs', href: '/en/d/alice/verbs', notes: 120, icon: '📘' },
  )
})
