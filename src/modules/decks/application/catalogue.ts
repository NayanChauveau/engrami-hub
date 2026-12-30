import { isEditionCode } from '../domain/edition'
import { validateDeckId, validateHandle } from '../domain/handle'
import type { RecordId } from '../domain/model'
import {
  parsePreview,
  usesScript,
  type DeckPreview,
  type Note,
  type Notetype,
} from '../domain/preview'
import { decodeCursor, encodeCursor, type CatalogueSortKey } from '../domain/ranking'
import { MAX_QUERY_LENGTH } from '../domain/search'
import { deckPagePath, editionAddress, previewPath, servePath } from '../domain/serving'
import type { DeckStatus } from '../domain/status'
import { tagSlug, type TagSlug } from '../domain/tags'
import type { Provenance } from '../domain/trusted-publishing'
import {
  SIZE_BUCKETS,
  type CatalogueIndex,
  type CatalogueTotal,
  type CatalogueQuery,
  type CatalogueRow,
  type IndexPage,
  type SizeBucket,
  type TagCount,
} from './catalogue-index'
import type { TagsStore } from './ports'
import type { RatingSummary } from './ratings'

/** Decks per catalogue page. */
export const CATALOGUE_PAGE_SIZE = 20

/** More than this many matches of a text search are not ranked: the page says to refine. */
export const SEARCH_CAP = 1000

/** At most this many tags filter a page at once (the rest of the address is ignored). */
export const MAX_TAG_FILTERS = 5

/** The most followed tags offered as filters on the catalogue. */
export const TOP_TAGS = 20

/** The catalogue's orders; an unknown one is the first, `relevant`. */
export const CATALOGUE_SORTS = [
  'relevant',
  'followers',
  'rating',
  'newest',
  'updated',
  'name',
  'size',
] as const satisfies readonly CatalogueSortKey[]
export type CatalogueSort = CatalogueSortKey
const isSort = (value: string): value is CatalogueSort =>
  (CATALOGUE_SORTS as readonly string[]).includes(value)

/** What the catalogue shows of one edition, from its latest version's summary. */
export interface EditionCard {
  code: string
  name: string
  description: string | null
  /** The deck's emoji for this edition, when it has one. */
  icon: string | null
  languages: string[]
  /** Notes of the latest version. */
  notes: number
}

/** One version in a deck page's history, with where a verified publish built it (else `null`). */
export interface PublicVersion {
  version: string
  receivedAt: Date
  notes: number
  source: Provenance | null
}

/** One edition on the deck page: its latest version, its history (newest first). */
export interface PublicEdition extends EditionCard {
  license: string | null
  /** The author's own page (unverified, `deck.json`): shown as « Deck website », never as a source. */
  homepage: string | null
  notes: number
  version: string
  receivedAt: Date
  /**
   * The latest version's verified source, as recorded on that version (a later unlink or rename
   * does not rewrite it); `null` when it was published with a deck token.
   */
  source: Provenance | null
  versions: PublicVersion[]
  /** Notes of the latest version's preview. */
  previews: number
}

export interface CatalogueStore {
  deck(
    handle: string,
    deckId: string,
  ): Promise<{ id: RecordId; status: DeckStatus; customerId: RecordId | null } | null>
  /** The deck's editions that have a latest version (any order). */
  editions(deck: RecordId): Promise<PublicEdition[]>
  /**
   * Distinct accounts following at least one edition of the deck, the author's own account not
   * counted, live (0 without any): the count the catalogue's cards show (the index's `followers`).
   */
  followers(deck: RecordId): Promise<number>
  /** The stored preview of the edition's latest version (unparsed), or `null`. */
  preview(deck: RecordId, edition: string): Promise<unknown>
}

export interface CatalogueDeps {
  store: CatalogueStore
  /** The catalogue's read model: one query per page. */
  index: Pick<CatalogueIndex, 'query' | 'topTags' | 'languages'>
  /** Tags as the filters see them: a merged slug resolves to its target. */
  tags: Pick<TagsStore, 'resolve'>
  /** The hub's public origin (`serverURL`): addresses and media URLs are absolute. */
  origin: string
  /** One card side as its own document, and its policy (adapters/preview/card-document.ts). */
  renderCard: CardRenderer
}

/** A media file's URL on the hub, or `''` when the name is not a file of the edition. */
export type MediaURL = (name: string) => string

/** The placeholders' copy, in the visitor's language (`lang`, a language tag). */
export interface PreviewLabels {
  lang: string
  image: string
  audio: string
  video: string
}

/**
 * Renders one side of a note as the preview route's own document, with the policy it is served
 * under. The markup belongs to an adapter: the application only says what to show.
 */
export type CardRenderer = (input: {
  notetype: Notetype
  note: Note
  side: 'front' | 'back'
  media: MediaURL
  mediaBase: string
  lang?: string | undefined
  title: string
  labels: PreviewLabels
}) => { html: string; csp: string }

/** The signed-in visitor's `customers` id, read only when a pending deck needs it. */
export type Viewer = () => Promise<RecordId | null>

/** Whether the request comes from a verified administrator, read only for a pending deck. */
export type Moderator = () => Promise<boolean>

const primary = (language: string) => language.toLowerCase().split('-')[0] ?? ''
const speaks = (edition: EditionCard, locale: string) =>
  edition.languages.some((language) => primary(language) === locale)
const byCode = <T extends { code: string }>(editions: readonly T[]): T[] =>
  [...editions].sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))

/** The edition in the visitor's language, otherwise the first by code; `null` without any. */
export function defaultEdition<T extends EditionCard>(
  editions: readonly T[],
  locale: string,
): T | null {
  const sorted = byCode(editions)
  return sorted.find((edition) => speaks(edition, locale)) ?? sorted[0] ?? null
}

const LANGUAGE = /^[a-z]{2,3}$/
const MAX_LICENSE_LENGTH = 64

export interface CatalogueCard {
  handle: string
  deckId: string
  href: string
  name: string
  description: string | null
  icon: string | null
  languages: string[]
  editions: string[]
  /** The shown tags, with the label the card shows. */
  tags: { slug: TagSlug; label: string }[]
  /** The shown edition's notes. */
  notes: number
  /** Average and count of the visible ratings; `null` without any. */
  rating: RatingSummary | null
  /** The author's account was deleted: the handle is marked on the card. */
  authorDeleted: boolean
  /** Distinct accounts following the deck, the author's own not counted; the card shows it from 1. */
  followers: number
  updatedAt: Date
}

/** A page of the catalogue, with the filters as they were understood. */
export interface CataloguePage {
  /** The text as typed (trimmed), for the search field. */
  query: string
  /** The canonical slugs filtering the page (merged tags resolved), at most `MAX_TAG_FILTERS`. */
  tags: TagSlug[]
  /** The label of each of `tags`, in the same order (its slug for a tag nobody knows). */
  tagLabels: string[]
  /** A primary language subtag, `''` for any. */
  language: string
  license: string | null
  size: SizeBucket | null
  sort: CatalogueSort
  /** Exact up to 10,000, `'many'` above; `'over-cap'` for more than 1,000 near spellings. */
  total: CatalogueTotal
  /** A text search matched more than `SEARCH_CAP` decks: only the best are ranked, refine it. */
  capped: boolean
  /** `after=` and `before=` values for the links; `null` at either end. */
  next: string | null
  previous: string | null
  languages: string[]
  topTags: TagCount[]
  decks: CatalogueCard[]
}

/** The request's filters, as they come from the address (all optional, all untrusted). */
export interface CatalogueParams {
  q?: string | undefined
  /** `tag=` repeated: one value or several. */
  tags?: string | readonly string[] | undefined
  lang?: string | undefined
  license?: string | undefined
  size?: string | undefined
  sort?: string | undefined
  after?: string | undefined
  before?: string | undefined
  locale: string
}

/** One card per deck, showing the edition in the visitor's language, otherwise the first by code. */
function cards(rows: readonly CatalogueRow[], locale: string): CatalogueCard[] {
  return rows.flatMap((row): CatalogueCard[] => {
    const shown = defaultEdition(row.editions, locale)
    if (!shown) return []
    return [
      {
        handle: row.handle,
        deckId: row.deckId,
        href: deckPagePath(locale, row.handle, row.deckId),
        name: shown.name,
        description: shown.description,
        icon: shown.icon,
        languages: shown.languages,
        editions: byCode(row.editions).map((edition) => edition.code),
        tags: row.tags.map((slug, i) => ({ slug, label: row.tagLabels[i] ?? slug })),
        notes: shown.notes,
        rating: row.rating,
        authorDeleted: row.authorDeleted,
        followers: row.followers,
        updatedAt: row.updatedAt,
      },
    ]
  })
}

/**
 * The canonical slugs of the `tag=` values: the invalid ones dropped, a merged tag replaced by its
 * target, duplicates removed, the first `MAX_TAG_FILTERS` kept. A tag nobody knows stays (it
 * matches no deck, which the page says).
 */
async function tagFilters(
  deps: CatalogueDeps,
  raw: string | readonly string[] | undefined,
  first: TagSlug[] = [],
): Promise<TagFilter[]> {
  const values = raw === undefined ? [] : typeof raw === 'string' ? [raw] : raw
  const parsed: TagSlug[] = [...first]
  for (const value of values) {
    const slug = tagSlug(value)
    if (slug.ok && !parsed.includes(slug.value)) parsed.push(slug.value)
    if (parsed.length >= MAX_TAG_FILTERS) break
  }
  const canonical = await Promise.all(
    parsed.map(async (slug): Promise<TagFilter> => {
      const tag = await deps.tags.resolve(slug)
      return tag ? { slug: tag.slug, label: tag.label } : { slug, label: slug }
    }),
  )
  return canonical.filter(
    (tag, index) => canonical.findIndex((other) => other.slug === tag.slug) === index,
  )
}

/** A tag filtering the page, with the label its chip shows. */
interface TagFilter {
  slug: TagSlug
  label: string
}

async function pageOf(
  deps: CatalogueDeps,
  input: CatalogueParams,
  filters: TagFilter[],
): Promise<CataloguePage> {
  const tags = filters.map((tag) => tag.slug)
  const query = (input.q ?? '').trim().slice(0, MAX_QUERY_LENGTH)
  const lower = (input.lang ?? '').trim().toLowerCase()
  const language = LANGUAGE.test(lower) ? lower : ''
  const license = (input.license ?? '').trim().slice(0, MAX_LICENSE_LENGTH) || null
  const size = SIZE_BUCKETS.find((bucket) => bucket === input.size) ?? null
  const sort = input.sort && isSort(input.sort) ? input.sort : 'relevant'
  const after = input.after ? decodeCursor(sort, input.after) : null
  const before = after || !input.before ? null : decodeCursor(sort, input.before)
  const [found, languages, topTags] = await Promise.all([
    deps.index.query({
      text: query,
      tags,
      languages: language ? [language] : [],
      license,
      size,
      sort,
      after,
      before,
      limit: CATALOGUE_PAGE_SIZE,
    }),
    deps.index.languages(),
    deps.index.topTags(TOP_TAGS),
  ])
  const cursor = (key: IndexPage['next']) => (key ? encodeCursor(sort, key) : null)
  return {
    query,
    tags,
    tagLabels: filters.map((tag) => tag.label),
    language,
    license,
    size,
    sort,
    total: found.total,
    capped:
      query !== '' &&
      (found.total === 'many' || found.total === 'over-cap' || found.total > SEARCH_CAP),
    next: cursor(found.next),
    previous: cursor(found.previous),
    languages,
    topTags,
    decks: cards(found.rows, input.locale),
  }
}

/**
 * `/{locale}/decks?q=&tag=&lang=&license=&size=&sort=&after=|before=`: approved decks, 20 per
 * page from the catalogue's index, in the order of `sort` (an unknown one is `relevant`), moved by
 * keyset cursors (an invalid one is the first page). One card per deck, showing the edition in the
 * visitor's language, otherwise the first by code.
 */
export async function catalogue(
  deps: CatalogueDeps,
  input: CatalogueParams,
): Promise<CataloguePage> {
  return pageOf(deps, input, await tagFilters(deps, input.tags))
}

export type TagPageResult =
  | { kind: 'tag'; tag: { slug: TagSlug; label: string }; page: CataloguePage }
  /** The slug was merged into another tag: the page moved there for good. */
  | { kind: 'redirect'; slug: TagSlug }
  | { kind: 'missing' }

/**
 * `/{locale}/decks/tag/<slug>?…`: the catalogue filtered on the tag (plus any other `tag=`), under
 * the tag's own address. A merged slug redirects to its target; a banned or unknown tag is missing.
 */
export async function tagPage(
  deps: CatalogueDeps,
  input: CatalogueParams & { slug: string },
): Promise<TagPageResult> {
  const slug = tagSlug(input.slug)
  if (!slug.ok) return { kind: 'missing' }
  const tag = await deps.tags.resolve(slug.value)
  if (tag?.bannedAt !== null) return { kind: 'missing' }
  if (tag.slug !== slug.value) return { kind: 'redirect', slug: tag.slug }
  const tags = await tagFilters(deps, input.tags, [tag.slug])
  return {
    kind: 'tag',
    tag: { slug: tag.slug, label: tag.label },
    page: await pageOf(deps, input, tags),
  }
}

/**
 * The `limit` most recently updated approved decks, as catalogue cards in the visitor's language
 * (the homepage's « Decks récents »): one index query, nothing else.
 */
export async function recentDecks(
  deps: CatalogueDeps,
  input: { locale: string; limit: number },
): Promise<CatalogueCard[]> {
  const query: CatalogueQuery = {
    text: '',
    tags: [],
    languages: [],
    license: null,
    size: null,
    sort: 'updated',
    after: null,
    before: null,
    limit: input.limit,
  }
  return cards((await deps.index.query(query)).rows, input.locale)
}

type Access =
  | { kind: 'missing' }
  | { kind: 'gone' }
  | { kind: 'open'; id: RecordId; status: DeckStatus; authorDeleted: boolean }

/**
 * Who may see a deck by its public address: anyone when approved, only its author and the
 * administrators (to review it) while pending (otherwise it does not exist), nobody once hidden.
 */
async function access(
  deps: CatalogueDeps,
  handle: string,
  deckId: string,
  viewer: Viewer,
  moderator?: Moderator,
): Promise<Access> {
  const validHandle = validateHandle(handle)
  if (!validHandle.ok || validHandle.value !== handle) return { kind: 'missing' }
  if (!validateDeckId(deckId).ok) return { kind: 'missing' }
  const deck = await deps.store.deck(handle, deckId)
  if (!deck) return { kind: 'missing' }
  if (deck.status === 'hidden') return { kind: 'gone' }
  if (deck.status === 'pending') {
    const customer = await viewer()
    const author = customer !== null && customer === deck.customerId
    if (!author && !(moderator && (await moderator()))) return { kind: 'missing' }
  }
  return { kind: 'open', id: deck.id, status: deck.status, authorDeleted: deck.customerId === null }
}

export type DeckPageResult =
  | { kind: 'missing' }
  | { kind: 'gone' }
  | {
      kind: 'found'
      id: RecordId
      handle: string
      deckId: string
      status: DeckStatus
      /** The author's account is deleted: the deck stays, its handle is marked. */
      authorDeleted: boolean
      /** The deck's icon: the visitor's edition, otherwise the first by code (not the tab chosen). */
      icon: string | null
      /** Distinct accounts following at least one edition. */
      followers: number
      /** Sorted by code. */
      editions: PublicEdition[]
      edition: PublicEdition
      /** The add-on address of an edition: `<base>/<edition>/`. */
      address: (code: string) => string
      /** The preview route of the shown edition's note `index`, one side. */
      preview: (index: number, side: 'front' | 'back') => string
      /** Per preview note, in order: whether its card uses a script (never run in the preview). */
      scripts: readonly boolean[]
    }

/**
 * `/{locale}/d/<handle>/<deck-id>?edition=`: the deck and its editions; the shown edition is the
 * one asked for, otherwise the visitor's language, otherwise the first by code.
 */
export async function deckPage(
  deps: CatalogueDeps,
  input: {
    handle: string
    deckId: string
    edition: string | undefined
    locale: string
    viewer: Viewer
    moderator?: Moderator
  },
): Promise<DeckPageResult> {
  const deck = await access(deps, input.handle, input.deckId, input.viewer, input.moderator)
  if (deck.kind !== 'open') return deck
  const [storedEditions, followers] = await Promise.all([
    deps.store.editions(deck.id),
    deps.store.followers(deck.id),
  ])
  const editions = byCode(storedEditions)
  const edition =
    editions.find((candidate) => candidate.code === input.edition) ??
    defaultEdition(editions, input.locale)
  if (!edition) return { kind: 'missing' }
  const { handle, deckId } = input
  const stored = parsePreview(await deps.store.preview(deck.id, edition.code))
  const scripts = (stored?.notes ?? []).map((note) => {
    const notetype = stored?.notetypes.find((candidate) => candidate.id === note.notetype)
    return notetype ? usesScript(notetype, note) : false
  })
  return {
    kind: 'found',
    id: deck.id,
    handle,
    deckId,
    status: deck.status,
    authorDeleted: deck.authorDeleted,
    icon: defaultEdition(editions, input.locale)?.icon ?? null,
    followers,
    editions,
    edition,
    address: (code) => editionAddress(deps.origin, handle, deckId, code),
    preview: (index, side) => previewPath(handle, deckId, edition.code, index, side, input.locale),
    scripts,
  }
}

export type PreviewResult =
  { kind: 'missing' } | { kind: 'card'; html: string; csp: string; public: boolean }

const INDEX = /^(0|[1-9]\d{0,2})$/

/**
 * `/preview/<handle>/<deck-id>/<edition>/<note>/<side>`: one side of a preview note of the
 * edition's latest version, as a whole document, with its policy. `public` says whether it may be
 * cached by anyone (approved deck) or only shown to the pending deck's author.
 */
export async function previewCard(
  deps: CatalogueDeps,
  input: {
    handle: string
    deckId: string
    edition: string
    index: string
    side: string
    labels: PreviewLabels
    viewer: Viewer
    moderator?: Moderator
  },
): Promise<PreviewResult> {
  const missing = { kind: 'missing' } as const
  if (!isEditionCode(input.edition) || !INDEX.test(input.index)) return missing
  if (input.side !== 'front' && input.side !== 'back') return missing
  const deck = await access(deps, input.handle, input.deckId, input.viewer, input.moderator)
  if (deck.kind !== 'open') return missing
  const preview: DeckPreview | null = parsePreview(await deps.store.preview(deck.id, input.edition))
  const note = preview?.notes[Number(input.index)]
  const notetype = preview?.notetypes.find((candidate) => candidate.id === note?.notetype)
  if (!preview || !note || !notetype) return missing
  const origin = deps.origin.replace(/\/+$/, '')
  const mediaBase = `${origin}${servePath(input.handle, input.deckId, input.edition, 'media')}/`
  const listed = new Set(preview.media)
  const media = (name: string) =>
    listed.has(name)
      ? `${origin}${servePath(input.handle, input.deckId, input.edition, 'media', name)}`
      : ''
  const { html, csp } = deps.renderCard({
    notetype,
    note,
    side: input.side,
    media,
    mediaBase,
    lang: preview.language,
    title: notetype.name,
    labels: input.labels,
  })
  return { kind: 'card', html, csp, public: deck.status === 'approved' }
}

/** Whether the deck at this public address was hidden (its page says it was withdrawn). */
export async function deckGone(
  deps: CatalogueDeps,
  input: { handle: string; deckId: string },
): Promise<boolean> {
  return (
    (await access(deps, input.handle, input.deckId, () => Promise.resolve(null))).kind === 'gone'
  )
}
