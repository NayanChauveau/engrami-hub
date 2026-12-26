import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import type { EditionCard } from '../../application/catalogue'
import type {
  CatalogueIndex,
  CatalogueTotal,
  IndexPage,
  CatalogueQuery,
  CatalogueRow,
  SizeBucket,
  TagCount,
} from '../../application/catalogue-index'
import type { RecordId } from '../../domain/model'
import { bayesian, relevance, type CatalogueSortKey, type CursorKey } from '../../domain/ranking'
import { foldSearch, MAX_QUERY_LENGTH, searchText } from '../../domain/search'
import type { TagSlug } from '../../domain/tags'
import { storeSitemapPlan } from './sitemap-source'
import { transactionDb, transactionHandle } from './transaction-db'

/*
 * The catalogue's read model on PostgreSQL (tables of migration 20261228_000100).
 *
 * Folding: done here, in TypeScript, with the domain's `foldSearch` (no `unaccent` extension). The
 * tsvector input, `search_text`, `name_key` and the visitor's query are folded the same way, then
 * the `simple` configuration only splits and lowercases.
 *
 * Search: `name` (A) of every edition, the shown tags (B), every edition's description (C) and the
 * handle (D); a deck is found by the name of any of its editions, as before the read model.
 *
 * Size buckets, on the display edition's note count: small < 500, medium 500–2,999, large ≥ 3,000.
 *
 * Pagination: keyset on each sort's index, ties broken by `deck` in the column's direction, so
 * the keyset is one row comparison on the whole index key (`(col DESC, deck DESC)`, `(name_key,
 * deck)`, `(size, deck)` read backward): a deep page in a large tie group stays an index range.
 * Text search ranks the first
 * 1,000 matches in score order (the typo fallback too; its total is counted to 1,000 only, see
 * `searchQuery`): with the « relevant » sort, the order is ts_rank (or the trigram
 * word similarity), then score, then deck, and the cursor holds the position in that capped list
 * (an offset of at most 1,000); with another sort, the keyset of that sort applies within the list.
 */

/** Notes from which a deck is « medium », then « large ». */
const MEDIUM_FROM = 500
const LARGE_FROM = 3000
/** Days within which a device's use makes a follower active. */
const ACTIVE_DAYS = 90
/** Text search ranks at most this many candidates, taken in score order. */
const CANDIDATES = 1000
/** Totals are exact up to this count, `'many'` above. */
const EXACT_TOTAL = 10_000
/**
 * Typo fallback past the cap: the most rows of the (score DESC, deck DESC) order walked for the
 * best near matches before the bitmap of every near match is sorted instead.
 */
const WALK_ROWS = 15_000
/**
 * Typo fallback: up to this many near matches, all of them are taken from the trigram bitmap
 * and sorted by score; above, the score order is walked (WALK_ROWS).
 */
const SPARSE_NEAR = 5_000
/** Trigram fallback: word similarity of the query to the searched text. */
const TRIGRAM_THRESHOLD = 0.3
/** Decimals kept of `rating_bayes`, so that its value survives a round trip in a cursor. */
const BAYES_DECIMALS = 6
const DEFAULT_BATCH = 1000
/**
 * How far before the last repair's start its successor looks again for changed decks: a change
 * whose transaction was still open then (its `updated_at` older than the start) is not missed.
 */
const REPAIR_OVERLAP_MS = 10 * 60 * 1000
/** catalogue_meta key: when the last successful repair started (database time, ISO). */
const REPAIRED_KEY = 'repaired_since'

type SQL = ReturnType<typeof sql>

/**
 * A PostgreSQL array literal, sent as one text parameter (drizzle would spread a JS array into a
 * list of parameters): `{"a","b\\"c"}`.
 */
const pgArray = (values: readonly (string | number)[]): string =>
  `{${values.map((value) => `"${String(value).replace(/[\\"]/g, '\\$&')}"`).join(',')}}`

const get = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const nullableText = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
/** A number as node-postgres gives it (numeric and bigint arrive as text), 0 when not one. */
const num = (value: unknown): number => {
  const number = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN
  return Number.isFinite(number) ? number : 0
}
const count = (value: unknown): number => Math.max(0, Math.trunc(num(value)))
const date = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'string' ? value : 0)
const roundBayes = (value: number): number => Number(value.toFixed(BAYES_DECIMALS))
/** Text without the characters PostgreSQL refuses (NUL) or that no visitor types (controls). */
const clean = (value: string): string => value.replace(/[\u0000-\u001f\u007f]/g, ' ')
const primaryLanguage = (tag: string): string => tag.split('-')[0]?.toLowerCase() ?? ''

/** One edition's latest version, as the row needs it. */
interface EditionFacts {
  code: string
  summary: unknown
  receivedAt: Date
}

/** What a deck's row is made of, read in a few statements for a whole batch of decks. */
interface DeckFacts {
  deck: RecordId
  status: string
  handle: string
  deckId: string
  approvedAt: Date
  editions: EditionFacts[]
  tags: string[]
  counters: Counters
}

interface Counters {
  followers: number
  activeFollowers: number
  ratingCount: number
  ratingSum: number
}

/** A row as written, before PostgreSQL builds its tsvector. */
interface EntryInput {
  deck: number
  handle: string
  deck_id: string
  name: string
  name_key: string
  description: string | null
  icon: string | null
  license: string | null
  homepage: string | null
  editions: EditionCard[]
  languages: string[]
  tags: string[]
  notes: number
  size: number
  followers: number
  active_followers: number
  rating_count: number
  rating_avg: number
  rating_bayes: number
  created_at: string
  updated_at: string
  score: number
  search_a: string
  search_b: string
  search_c: string
  search_d: string
  search_text: string
}

const ratingFields = (counters: Counters, mean: number | null, updatedAt: Date, now: Date) => {
  const { ratingCount, ratingSum } = counters
  const average = ratingCount > 0 ? ratingSum / ratingCount : 0
  // Until the periodic job has stored the site-wide mean, a deck's own mean stands for it: its
  // rating then neither lifts nor sinks it.
  const m = mean ?? average
  const ratingBayes = roundBayes(bayesian({ sum: ratingSum, count: ratingCount, mean: m }))
  const score = relevance({
    activeFollowers: counters.activeFollowers,
    followers: counters.followers,
    ratingBayes,
    ratingCount,
    mean: m,
    daysSinceUpdate: Math.max(0, (now.getTime() - updatedAt.getTime()) / 86_400_000),
  })
  return { average, ratingBayes, score }
}

/** The deck's row, or null when the catalogue does not show it. */
function entryOf(facts: DeckFacts, mean: number | null, now: Date): EntryInput | null {
  if (facts.status !== 'approved' || facts.editions.length === 0) return null
  const editions = [...facts.editions].sort((a, b) =>
    a.code < b.code ? -1 : a.code > b.code ? 1 : 0,
  )
  const cards: EditionCard[] = editions.map(({ code, summary }) => ({
    code,
    name: text(get(summary, 'name')),
    description: nullableText(get(summary, 'description')),
    icon: nullableText(get(summary, 'icon')),
    languages: strings(get(summary, 'languages')),
    notes: count(get(summary, 'notes')),
  }))
  const display = editions[0]?.summary
  const shown = cards[0]
  if (!shown) return null
  const updatedAt = new Date(Math.max(...editions.map((e) => e.receivedAt.getTime())))
  const languages = [
    ...new Set(cards.flatMap((card) => card.languages.map(primaryLanguage)).filter(Boolean)),
  ].sort()
  const tags = [...facts.tags].sort()
  const { average, ratingBayes, score } = ratingFields(facts.counters, mean, updatedAt, now)
  return {
    deck: facts.deck,
    handle: facts.handle,
    deck_id: facts.deckId,
    name: shown.name,
    name_key: foldSearch(shown.name).trim(),
    description: shown.description,
    icon: shown.icon,
    license: nullableText(get(display, 'license')),
    homepage: nullableText(get(display, 'homepage')),
    editions: cards,
    languages,
    tags,
    notes: shown.notes,
    size: count(get(display, 'size')),
    followers: facts.counters.followers,
    active_followers: facts.counters.activeFollowers,
    rating_count: facts.counters.ratingCount,
    rating_avg: average,
    rating_bayes: ratingBayes,
    created_at: facts.approvedAt.toISOString(),
    updated_at: updatedAt.toISOString(),
    score,
    search_a: foldSearch(cards.map((card) => card.name).join('\n')),
    search_b: tags.join(' '),
    search_c: foldSearch(cards.map((card) => card.description ?? '').join('\n')),
    search_d: foldSearch(facts.handle),
    search_text: cards.map((card) => searchText(card.name, card.description)).join('\n'),
  }
}

/** How each sort orders, on which column, and how its cursor value is read back. */
interface SortSpec {
  column: string
  desc: boolean
  /**
   * Direction of the `deck` tie-break: always the column's, so that the keyset is one row
   * comparison on the whole index key (an index condition, even inside a large tie group).
   */
  deckDesc: boolean
  kind: 'number' | 'integer' | 'time' | 'text'
  /** The SQL type the cursor's value is compared as (the column's, so its index serves). */
  cast: string
  key: (row: RawRow) => number | string
}

type RawRow = Record<string, unknown>

const SORTS: Record<CatalogueSortKey, SortSpec> = {
  relevant: {
    column: 'score',
    desc: true,
    deckDesc: true,
    kind: 'number',
    cast: 'double precision',
    key: (r) => num(r['score']),
  },
  followers: {
    column: 'followers',
    desc: true,
    deckDesc: true,
    kind: 'integer',
    cast: 'bigint',
    key: (r) => count(r['followers']),
  },
  rating: {
    column: 'rating_bayes',
    desc: true,
    deckDesc: true,
    kind: 'number',
    cast: 'numeric',
    key: (r) => num(r['rating_bayes']),
  },
  newest: {
    column: 'created_at',
    desc: true,
    deckDesc: true,
    kind: 'time',
    cast: 'timestamptz',
    key: (r) => date(r['created_at']).getTime(),
  },
  updated: {
    column: 'updated_at',
    desc: true,
    deckDesc: true,
    kind: 'time',
    cast: 'timestamptz',
    key: (r) => date(r['updated_at']).getTime(),
  },
  name: {
    column: 'name_key',
    desc: false,
    deckDesc: false,
    kind: 'text',
    cast: 'text',
    key: (r) => text(r['name_key']),
  },
  // Largest first: the (size, deck) index read backward, so the tie-break is deck descending.
  size: {
    column: 'size',
    desc: true,
    deckDesc: true,
    kind: 'integer',
    cast: 'bigint',
    key: (r) => num(r['size']),
  },
}

/** Timestamps a cursor may hold: years 1 to 9999. */
const MIN_TIME = -62_135_596_800_000
const MAX_TIME = 253_402_300_799_999
const MAX_INT = 2_147_483_647

/** The cursor's value as SQL of the sort column's type, or null when it cannot be one. */
function cursorValue(spec: SortSpec, key: CursorKey): SQL | null {
  if (!Number.isSafeInteger(key.deck) || key.deck <= 0 || key.deck > MAX_INT) return null
  const value = key.value
  switch (spec.kind) {
    case 'text':
      return typeof value === 'string' && !value.includes('\u0000') ? sql`${value}::text` : null
    case 'integer':
      return typeof value === 'number' && Number.isSafeInteger(value)
        ? sql`${value}::${sql.raw(spec.cast)}`
        : null
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
        ? sql`${String(value)}::${sql.raw(spec.cast)}`
        : null
    case 'time':
      return typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= MIN_TIME &&
        value <= MAX_TIME
        ? sql`(timestamptz 'epoch' + ${value}::bigint * interval '1 millisecond')`
        : null
  }
}

/** Rows strictly past the cursor in the sort's order (`forward`), or strictly before it. */
function keysetCondition(
  spec: SortSpec,
  key: CursorKey,
  forward: boolean,
  alias: string,
): SQL | null {
  const value = cursorValue(spec, key)
  if (!value) return null
  const column = sql.raw(`${alias}."${spec.column}"`)
  const deck = sql.raw(`${alias}."deck"`)
  const deckValue = sql`${key.deck}::integer`
  // Past the cursor in the order (column, deck), both in the same direction (SORTS).
  const past = spec.desc === forward ? sql`<` : sql`>`
  return sql`(${column}, ${deck}) ${past} (${value}, ${deckValue})`
}

function orderBy(spec: SortSpec, forward: boolean, alias: string): SQL {
  const way = (desc: boolean) => sql.raw(desc === forward ? 'DESC' : 'ASC')
  return sql`${sql.raw(`${alias}."${spec.column}"`)} ${way(spec.desc)}, ${sql.raw(`${alias}."deck"`)} ${way(spec.deckDesc)}`
}

/**
 * The keyset condition and order of a sort on `catalogue_entries c`, as `query` uses them (exported
 * for the plan test); null when the cursor cannot be read for that sort.
 */
export function keysetSql(
  sort: CatalogueSortKey,
  key: CursorKey,
  forward: boolean,
): { where: SQL; order: SQL } | null {
  const spec = SORTS[sort]
  const where = keysetCondition(spec, key, forward, 'c')
  return where ? { where, order: orderBy(spec, forward, 'c') } : null
}

const SIZE_FILTERS: Record<SizeBucket, SQL> = {
  small: sql`c.notes < ${MEDIUM_FROM}`,
  medium: sql`c.notes >= ${MEDIUM_FROM} AND c.notes < ${LARGE_FROM}`,
  large: sql`c.notes >= ${LARGE_FROM}`,
}

function filtersOf(input: CatalogueQuery): SQL {
  const parts: SQL[] = [sql`TRUE`]
  const tags = input.tags.map((tag) => clean(String(tag)))
  const languages = input.languages.map((language) => clean(language).toLowerCase())
  if (tags.length > 0) parts.push(sql`c.tags @> ${pgArray(tags)}::text[]`)
  if (languages.length > 0) parts.push(sql`c.languages && ${pgArray(languages)}::text[]`)
  if (input.license !== null) parts.push(sql`c.license = ${clean(input.license)}`)
  if (input.size !== null && Object.hasOwn(SIZE_FILTERS, input.size))
    parts.push(SIZE_FILTERS[input.size])
  return sql.join(parts, sql` AND `)
}

/** The visitor's text, folded like the stored one; empty when it holds no letter or digit. */
function queryText(raw: string): string {
  const folded = foldSearch(clean(typeof raw === 'string' ? raw : ''))
    .slice(0, MAX_QUERY_LENGTH)
    .trim()
  return /[\p{L}\p{N}]/u.test(folded) ? folded : ''
}

const ROW_COLUMNS = sql.raw(`c.deck, c.handle, c.deck_id, c.name, c.name_key, c.description,
  c.icon, c.license, c.homepage, c.editions, c.languages, c.tags, c.notes, c.size, c.followers,
  c.active_followers, c.rating_count, c.rating_avg, c.rating_bayes, c.created_at, c.updated_at,
  c.score`)

/** The shown tags' labels, in the order of `c.tags` (a slug without its tag row shows as itself). */
const TAG_LABELS =
  sql.raw(`(SELECT coalesce(array_agg(coalesce(t.label, u.slug) ORDER BY u.n), '{}')
  FROM unnest(c.tags) WITH ORDINALITY AS u(slug, n) LEFT JOIN tags t ON t.slug = u.slug)
  AS tag_labels`)

function rowOf(raw: RawRow): CatalogueRow {
  const ratingCount = count(raw['rating_count'])
  return {
    deck: count(raw['deck']),
    handle: text(raw['handle']),
    deckId: text(raw['deck_id']),
    name: text(raw['name']),
    description: nullableText(raw['description']),
    icon: nullableText(raw['icon']),
    license: nullableText(raw['license']),
    homepage: nullableText(raw['homepage']),
    editions: (Array.isArray(raw['editions']) ? raw['editions'] : []).map((value: unknown) => ({
      code: text(get(value, 'code')),
      name: text(get(value, 'name')),
      description: nullableText(get(value, 'description')),
      icon: nullableText(get(value, 'icon')),
      languages: strings(get(value, 'languages')),
      notes: count(get(value, 'notes')),
    })),
    languages: strings(raw['languages']),
    tags: strings(raw['tags']) as TagSlug[],
    tagLabels: strings(raw['tag_labels']),
    notes: count(raw['notes']),
    size: num(raw['size']),
    followers: count(raw['followers']),
    activeFollowers: count(raw['active_followers']),
    rating: ratingCount > 0 ? { average: num(raw['rating_avg']), count: ratingCount } : null,
    ratingBayes: num(raw['rating_bayes']),
    createdAt: date(raw['created_at']),
    updatedAt: date(raw['updated_at']),
    score: num(raw['score']),
    authorDeleted: raw['author_deleted'] === true,
  }
}

const tagCountOf = (raw: RawRow): TagCount => ({
  slug: text(raw['tag']) as TagSlug,
  label: text(raw['label']),
  decks: count(raw['decks']),
  followers: count(raw['followers']),
})

/**
 * The catalogue's read model on PostgreSQL through Payload's drizzle. With `req`, the writes join
 * that request's transaction. `clock` dates the freshness and the active followers' window.
 */
export function payloadCatalogueIndex(
  payload: Payload,
  req?: Partial<PayloadRequest>,
  options: {
    clock?: () => Date
    sitemapEntriesPerPage?: number
    /** WALK_ROWS and SPARSE_NEAR, smaller in a test of the typo fallback's branches. */
    typoWalkRows?: number
    typoSparseNear?: number
  } = {},
): CatalogueIndex {
  const walkRows = options.typoWalkRows ?? WALK_ROWS
  const sparseNear = options.typoSparseNear ?? SPARSE_NEAR
  const clock = options.clock ?? (() => new Date())
  const database = () => transactionDb(payload, req)
  type Db = Awaited<ReturnType<typeof database>>
  const rowsOf = async (db: Db, query: SQL): Promise<RawRow[]> =>
    ((await db.execute(query)) as { rows: RawRow[] }).rows

  const storedMean = async (db: Db): Promise<number | null> => {
    const [row] = await rowsOf(db, sql`SELECT value FROM catalogue_meta WHERE key = 'mean'`)
    const value = row?.['value']
    return typeof value === 'number' && Number.isFinite(value) ? value : null
  }

  const putMeta = (db: Db, key: string, value: unknown) =>
    db.execute(sql`
      INSERT INTO catalogue_meta (key, value) VALUES (${key}, ${JSON.stringify(value)}::jsonb)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`)

  /** Followers, active followers and visible ratings of these decks, by indexed lookups. */
  const countersOf = async (db: Db, decks: number[], now: Date): Promise<Map<number, Counters>> => {
    const since = new Date(now.getTime() - ACTIVE_DAYS * 86_400_000).toISOString()
    const rows = await rowsOf(
      db,
      sql`
      SELECT d.id AS deck,
        (SELECT count(DISTINCT f.customer_id) FROM follows f JOIN editions e ON e.id = f.edition_id
          WHERE e.deck_id = d.id AND f.customer_id IS DISTINCT FROM a.customer_id) AS followers,
        (SELECT count(DISTINCT f.customer_id) FROM follows f JOIN editions e ON e.id = f.edition_id
          WHERE e.deck_id = d.id AND f.customer_id IS DISTINCT FROM a.customer_id
            AND EXISTS (SELECT 1 FROM device_tokens t
              WHERE t.customer_id = f.customer_id AND t.last_used_at >= ${since}::timestamptz)
        ) AS active,
        r.n AS rating_count, r.total AS rating_sum
      FROM decks d
      JOIN authors a ON a.id = d.author_id
      LEFT JOIN LATERAL (
        SELECT count(*) AS n, coalesce(sum(stars), 0) AS total
        FROM ratings WHERE subject_id = d.id AND hidden IS NOT TRUE) r ON TRUE
      WHERE d.id = ANY(${pgArray(decks)}::int[])`,
    )
    return new Map(
      rows.map((row) => [
        count(row['deck']),
        {
          followers: count(row['followers']),
          activeFollowers: count(row['active']),
          ratingCount: count(row['rating_count']),
          ratingSum: num(row['rating_sum']),
        },
      ]),
    )
  }

  /** Everything the rows of these decks are made of, in four statements. */
  const factsOf = async (db: Db, decks: number[], now: Date): Promise<DeckFacts[]> => {
    if (decks.length === 0) return []
    const ids = sql`${pgArray(decks)}::int[]`
    const [deckRows, editionRows, tagRows, counters] = await Promise.all([
      rowsOf(
        db,
        sql`SELECT d.id, d.status, d.deck_id, coalesce(d.approved_at, d.created_at) AS approved_at,
          a.handle FROM decks d JOIN authors a ON a.id = d.author_id WHERE d.id = ANY(${ids})`,
      ),
      rowsOf(
        db,
        sql`SELECT e.deck_id AS deck, e.code, v.summary - 'search' AS summary, v.received_at
          FROM editions e JOIN versions v ON v.id = e.latest_version_id
          WHERE e.deck_id = ANY(${ids})`,
      ),
      rowsOf(
        db,
        sql`SELECT dt.deck_id AS deck, t.slug FROM deck_tags dt JOIN tags t ON t.id = dt.tag_id
          WHERE dt.deck_id = ANY(${ids}) AND t.merged_into_id IS NULL AND t.banned_at IS NULL`,
      ),
      countersOf(db, decks, now),
    ])
    const editions = new Map<number, EditionFacts[]>()
    for (const row of editionRows) {
      const deck = count(row['deck'])
      editions.set(deck, [
        ...(editions.get(deck) ?? []),
        { code: text(row['code']), summary: row['summary'], receivedAt: date(row['received_at']) },
      ])
    }
    const tags = new Map<number, string[]>()
    for (const row of tagRows) {
      const deck = count(row['deck'])
      tags.set(deck, [...(tags.get(deck) ?? []), text(row['slug'])])
    }
    return deckRows.map((row) => {
      const deck = count(row['id'])
      return {
        deck,
        status: text(row['status']),
        handle: text(row['handle']),
        deckId: text(row['deck_id']),
        approvedAt: date(row['approved_at']),
        editions: editions.get(deck) ?? [],
        tags: tags.get(deck) ?? [],
        counters: counters.get(deck) ?? {
          followers: 0,
          activeFollowers: 0,
          ratingCount: 0,
          ratingSum: 0,
        },
      }
    })
  }

  /** Writes these rows (one statement) and removes the rows of the other decks given. */
  const writeRows = async (db: Db, decks: number[], entries: EntryInput[]): Promise<void> => {
    const kept = new Set(entries.map((e) => e.deck))
    const gone = decks.filter((deck) => !kept.has(deck))
    if (gone.length > 0)
      await db.execute(sql`DELETE FROM catalogue_entries WHERE deck = ANY(${pgArray(gone)}::int[])`)
    if (entries.length === 0) return
    const sorted = [...entries].sort((a, b) => a.deck - b.deck)
    await db.execute(sql`
      INSERT INTO catalogue_entries (deck, handle, deck_id, name, name_key, description, icon,
        license, homepage, editions, languages, tags, notes, size, followers, active_followers,
        rating_count, rating_avg, rating_bayes, created_at, updated_at, score, search, search_text)
      SELECT r.deck, r.handle, r.deck_id, r.name, r.name_key, r.description, r.icon, r.license,
        r.homepage, r.editions, r.languages, r.tags, r.notes, r.size, r.followers,
        r.active_followers, r.rating_count, r.rating_avg, r.rating_bayes, r.created_at,
        r.updated_at, r.score,
        setweight(to_tsvector('simple', r.search_a), 'A') ||
          setweight(to_tsvector('simple', r.search_b), 'B') ||
          setweight(to_tsvector('simple', r.search_c), 'C') ||
          setweight(to_tsvector('simple', r.search_d), 'D'),
        r.search_text
      FROM jsonb_to_recordset(${JSON.stringify(sorted)}::jsonb) AS r(deck integer, handle text,
        deck_id text, name text, name_key text, description text, icon text, license text,
        homepage text, editions jsonb, languages text[], tags text[], notes integer, size bigint,
        followers integer, active_followers integer, rating_count integer, rating_avg numeric,
        rating_bayes numeric, created_at timestamptz, updated_at timestamptz,
        score double precision, search_a text, search_b text, search_c text, search_d text,
        search_text text)
      ON CONFLICT (deck) DO UPDATE SET handle = EXCLUDED.handle, deck_id = EXCLUDED.deck_id,
        name = EXCLUDED.name, name_key = EXCLUDED.name_key, description = EXCLUDED.description,
        icon = EXCLUDED.icon, license = EXCLUDED.license, homepage = EXCLUDED.homepage,
        editions = EXCLUDED.editions, languages = EXCLUDED.languages, tags = EXCLUDED.tags,
        notes = EXCLUDED.notes, size = EXCLUDED.size, followers = EXCLUDED.followers,
        active_followers = EXCLUDED.active_followers, rating_count = EXCLUDED.rating_count,
        rating_avg = EXCLUDED.rating_avg, rating_bayes = EXCLUDED.rating_bayes,
        created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at,
        score = EXCLUDED.score, search = EXCLUDED.search, search_text = EXCLUDED.search_text`)
  }

  /** Rewrites these decks' rows from the collections (or removes them); returns the rows kept. */
  const reproject = async (
    db: Db,
    decks: number[],
    mean: number | null,
    now: Date,
  ): Promise<EntryInput[]> => {
    const entries = (await factsOf(db, decks, now))
      .map((facts) => entryOf(facts, mean, now))
      .filter((entry): entry is EntryInput => entry !== null)
    await writeRows(db, decks, entries)
    return entries
  }

  /** The database's clock: what the repair's watermark is measured against. */
  const databaseNow = async (db: Db): Promise<string> => {
    const [row] = await rowsOf(db, sql`SELECT statement_timestamp() AS now`)
    return date(row?.['now']).toISOString()
  }

  /** Where the next repair starts looking for changes: the last start, minus the overlap. */
  const repairFrom = async (db: Db): Promise<string> => {
    const [row] = await rowsOf(
      db,
      sql`SELECT value FROM catalogue_meta WHERE key = ${REPAIRED_KEY}`,
    )
    const value = row?.['value']
    const time = typeof value === 'string' ? Date.parse(value) : Number.NaN
    return Number.isFinite(time) ? new Date(time - REPAIR_OVERLAP_MS).toISOString() : '-infinity'
  }

  /**
   * The next `size` decks after `last` (by id) whose deck, edition or author row changed since
   * `from`: each source read through its `updated_at` index.
   */
  const changedDecks = async (db: Db, from: string, last: number, size: number) =>
    (
      await rowsOf(
        db,
        sql`SELECT id FROM (
          SELECT id FROM decks WHERE updated_at > ${from}::timestamptz
          UNION SELECT deck_id AS id FROM editions WHERE updated_at > ${from}::timestamptz
          UNION SELECT d.id FROM authors a JOIN decks d ON d.author_id = a.id
            WHERE a.updated_at > ${from}::timestamptz) changed
        WHERE id > ${last} ORDER BY id LIMIT ${size}`,
      )
    ).map((row) => count(row['id']))

  /**
   * Of these rows, the ones whose deck no longer qualifies (not approved, or gone) or whose shown
   * tags differ from the deck's: a write path whose catalogue write failed left them stale.
   */
  const driftedRows = async (db: Db, batch: RawRow[]): Promise<Set<number>> => {
    const ids = batch.map((row) => count(row['deck']))
    const facts = await rowsOf(
      db,
      sql`SELECT d.id, d.status,
          coalesce((SELECT array_agg(t.slug) FROM deck_tags dt JOIN tags t ON t.id = dt.tag_id
            WHERE dt.deck_id = d.id AND t.merged_into_id IS NULL AND t.banned_at IS NULL), '{}')
            AS tags
        FROM decks d WHERE d.id = ANY(${pgArray(ids)}::int[])`,
    )
    const actual = new Map(facts.map((row) => [count(row['id']), row]))
    const sameTags = (a: string[], b: string[]) =>
      a.length === b.length && [...a].sort().every((tag, n) => tag === [...b].sort()[n])
    const drifted = new Set<number>()
    for (const row of batch) {
      const deck = count(row['deck'])
      const fact = actual.get(deck)
      if (fact?.['status'] !== 'approved' || !sameTags(strings(fact['tags']), strings(row['tags'])))
        drifted.add(deck)
    }
    return drifted
  }

  /** The site-wide mean of visible ratings, summed `batchSize` ratings at a time; null if none. */
  const siteMean = async (db: Db, batchSize: number): Promise<number | null> => {
    let last = 0
    let total = 0
    let n = 0
    for (;;) {
      const [row] = await rowsOf(
        db,
        sql`SELECT max(id) AS last, coalesce(sum(stars), 0) AS total, count(*) AS n FROM (
          SELECT id, stars FROM ratings WHERE id > ${last} AND hidden IS NOT TRUE
          ORDER BY id LIMIT ${batchSize}) x`,
      )
      const seen = count(row?.['n'])
      if (seen === 0) break
      total += num(row?.['total'])
      n += seen
      last = count(row?.['last'])
    }
    return n > 0 ? total / n : null
  }

  /** Tag counts and the languages list, accumulated while the rows are scanned. */
  const aggregates = () => {
    const tags = new Map<string, { decks: number; followers: number }>()
    const languages = new Set<string>()
    return {
      add(row: { tags: readonly string[]; languages: readonly string[]; followers: number }) {
        for (const tag of row.tags) {
          const known = tags.get(tag) ?? { decks: 0, followers: 0 }
          known.decks += 1
          known.followers += row.followers
          tags.set(tag, known)
        }
        for (const language of row.languages) languages.add(language)
      },
      /** Replaces `tag_counts` and the `languages` entry in one transaction. */
      async write(batchSize: number) {
        const counts = [...tags.entries()].map(([tag, c]) => ({ tag, ...c }))
        // On the adapter's own handle (the request's transaction, if any: then a savepoint).
        await (
          await database()
        ).transaction(async (tx) => {
          await tx.execute(sql`DELETE FROM tag_counts`)
          for (let i = 0; i < counts.length; i += batchSize)
            await tx.execute(sql`
              INSERT INTO tag_counts (tag, label, decks, followers)
              SELECT r.tag, coalesce(t.label, r.tag), r.decks, r.followers
              FROM jsonb_to_recordset(${JSON.stringify(counts.slice(i, i + batchSize))}::jsonb)
                AS r(tag text, decks integer, followers integer)
              LEFT JOIN tags t ON t.slug = r.tag`)
          await tx.execute(sql`
            INSERT INTO catalogue_meta (key, value)
            VALUES ('languages', ${JSON.stringify([...languages].sort())}::jsonb)
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`)
        })
      },
    }
  }

  const batchOf = (size: number | undefined): number =>
    size !== undefined && Number.isSafeInteger(size) && size > 0 ? size : DEFAULT_BATCH

  /** A page of rows (`limit + 1` to know whether more follow) in the sort's order or its reverse. */
  const browsePage = async (
    db: Db,
    input: CatalogueQuery,
    spec: SortSpec,
    limit: number,
    cursor: { key: CursorKey; forward: boolean } | null,
    from: SQL,
  ): Promise<RawRow[] | null> => {
    const forward = cursor?.forward ?? true
    const condition = cursor ? keysetCondition(spec, cursor.key, forward, 'c') : sql`TRUE`
    if (!condition) return null
    return rowsOf(
      db,
      sql`SELECT ${ROW_COLUMNS}, ${TAG_LABELS}, a.customer_id IS NULL AS author_deleted
        FROM (SELECT c.* FROM ${from} WHERE ${filtersOf(input)} AND ${condition}
          ORDER BY ${orderBy(spec, forward, 'c')} LIMIT ${limit + 1}) c
        LEFT JOIN decks d ON d.id = c.deck LEFT JOIN authors a ON a.id = d.author_id
        ORDER BY ${orderBy(spec, forward, 'c')}`,
    )
  }

  /** Keyset paging of a sort, from the table or from a capped candidate list. */
  const keysetQuery = async (
    db: Db,
    input: CatalogueQuery,
    limit: number,
    from: SQL,
    total: CatalogueTotal,
  ): Promise<IndexPage> => {
    const spec = SORTS[input.sort]
    const cursor = input.after
      ? { key: input.after, forward: true }
      : input.before
        ? { key: input.before, forward: false }
        : null
    let raw = cursor ? await browsePage(db, input, spec, limit, cursor, from) : null
    // A cursor that cannot be read, or that leads nowhere (stale), gives the first page.
    const usedCursor = cursor !== null && raw !== null && raw.length > 0
    if (!usedCursor) raw = await browsePage(db, input, spec, limit, null, from)
    const rows = raw ?? []
    const more = rows.length > limit
    const page = rows.slice(0, limit)
    const keyOf = (row: RawRow | undefined): CursorKey | null =>
      row ? { deck: count(row['deck']), value: spec.key(row) } : null
    if (usedCursor && !cursor.forward) {
      page.reverse()
      return {
        rows: page.map(rowOf),
        total,
        next: keyOf(page[page.length - 1]),
        previous: more ? keyOf(page[0]) : null,
      }
    }
    return {
      rows: page.map(rowOf),
      total,
      next: more ? keyOf(page[page.length - 1]) : null,
      previous: usedCursor ? keyOf(page[0]) : null,
    }
  }

  /** The matches counted up to `cap + 1`: exact up to `cap`, `above` past it. */
  const cappedTotal = async (
    db: Db,
    condition: SQL,
    cap: number,
    above: 'many' | 'over-cap',
  ): Promise<CatalogueTotal> => {
    const [row] = await rowsOf(
      db,
      sql`SELECT count(*) AS n FROM (SELECT 1 FROM catalogue_entries c WHERE ${condition}
        LIMIT ${cap + 1}) x`,
    )
    const n = count(row?.['n'])
    return n > cap ? above : n
  }

  /** Text search: the matches (or near matches) among the first candidates in score order. */
  const searchQuery = async (
    db: Db,
    input: CatalogueQuery,
    q: string,
    limit: number,
  ): Promise<IndexPage> => {
    const tsquery = sql`websearch_to_tsquery('simple', ${q})`
    const filters = filtersOf(input)
    let match = sql`c.search @@ ${tsquery}`
    let rank = sql`ts_rank(c.search, ${tsquery})`
    let total = await cappedTotal(db, sql`${filters} AND ${match}`, EXACT_TOTAL, 'many')
    // The candidates in the (score DESC, deck DESC) index's order; ranks are computed over them
    // only, in the outer query.
    let candidates = sql`(SELECT c.* FROM catalogue_entries c
      WHERE ${filters} AND ${match} ORDER BY c.score DESC, c.deck DESC LIMIT ${CANDIDATES}) c`
    if (total === 0) {
      // Nothing has these words: near spellings, by trigram word similarity (the GIN index
      // serves `<%` at the transaction's threshold). Every near match is rechecked on its whole
      // text, so the total shown counts only to CANDIDATES (`'over-cap'` above: the page says to
      // refine).
      // pg_trgm declares `<%` as cheap as `=`: with a broad typo the planner would read the
      // table in order and run word_similarity on every row it meets. Sequential scans are off
      // for this transaction only, which is safe because `query` runs the search in a top-level
      // transaction of its own: in a request's transaction (a savepoint) the setting would last
      // until that transaction's end.
      await db.execute(
        sql`SELECT set_config('pg_trgm.word_similarity_threshold', ${String(TRIGRAM_THRESHOLD)}, true),
          set_config('enable_seqscan', 'off', true)`,
      )
      match = sql`${q} <% c.search_text`
      rank = sql`word_similarity(${q}, c.search_text)`
      // The near matches, up to SPARSE_NEAR of them, from the trigram bitmap in no order (each
      // is rechecked once), sorted here by score. Few enough: the best CANDIDATES of them are
      // the candidates, by key, with no second recheck. The total shown stops at the cap.
      const all = sql`SELECT c.* FROM catalogue_entries c WHERE ${filters} AND ${match}`
      const found = (
        await rowsOf(
          db,
          sql`SELECT deck FROM (SELECT c.deck, c.score FROM catalogue_entries c
            WHERE ${filters} AND ${match} LIMIT ${sparseNear + 1}) x
            ORDER BY score DESC, deck DESC`,
        )
      ).map((row) => count(row['deck']))
      const near = found.length
      total = near > CANDIDATES ? 'over-cap' : near
      candidates = sql`(SELECT c.* FROM catalogue_entries c
        WHERE c.deck = ANY(${pgArray(found.slice(0, CANDIDATES))}::integer[])) c`
      if (near > sparseNear)
        // Many: walk the score order (filters applied) for at most `walkRows` rows. When
        // CANDIDATES near matches lie there, they are the best ones, since every other row comes
        // later in that order. Otherwise they are sparse along it, and the bitmap of all of them
        // is sorted instead (a CTE is only run when read, so one branch runs).
        candidates = sql`(WITH walked AS MATERIALIZED (
            SELECT c.* FROM (SELECT c.* FROM catalogue_entries c WHERE ${filters}
              ORDER BY c.score DESC, c.deck DESC LIMIT ${walkRows}) c
            WHERE ${match} ORDER BY c.score DESC, c.deck DESC LIMIT ${CANDIDATES}),
          sparse AS MATERIALIZED (${all})
          SELECT * FROM walked WHERE (SELECT count(*) FROM walked) >= ${CANDIDATES}
          UNION ALL
          (SELECT * FROM sparse WHERE (SELECT count(*) FROM walked) < ${CANDIDATES}
            ORDER BY score DESC, deck DESC LIMIT ${CANDIDATES})) c`
    }
    if (input.sort !== 'relevant') return keysetQuery(db, input, limit, candidates, total)

    // Ranked by relevance: the cursor holds a position in the capped list.
    const position = (key: CursorKey | null): number | null =>
      key &&
      Number.isSafeInteger(key.value) &&
      Number(key.value) >= 0 &&
      Number(key.value) < CANDIDATES
        ? Number(key.value)
        : null
    const after = position(input.after)
    const before = after === null ? position(input.before) : null
    let offset = after !== null ? after + 1 : before !== null ? Math.max(0, before - limit) : 0
    let take = before !== null ? Math.min(limit, before) : limit
    const read = (from: number, size: number) =>
      rowsOf(
        db,
        sql`SELECT ${ROW_COLUMNS}, ${TAG_LABELS}, a.customer_id IS NULL AS author_deleted
          FROM ${candidates}
          LEFT JOIN decks d ON d.id = c.deck LEFT JOIN authors a ON a.id = d.author_id
          ORDER BY ${rank} DESC, c.score DESC, c.deck DESC LIMIT ${size + 1} OFFSET ${from}`,
      )
    let rows = take > 0 ? await read(offset, take) : []
    if (rows.length === 0 && (after !== null || before !== null)) {
      // Stale: the first page.
      offset = 0
      take = limit
      rows = await read(0, limit)
    }
    const page = rows.slice(0, take)
    const more = rows.length > take
    const last = page[page.length - 1]
    const first = page[0]
    return {
      rows: page.map(rowOf),
      total,
      next: more && last ? { deck: count(last['deck']), value: offset + page.length - 1 } : null,
      previous: offset > 0 && first ? { deck: count(first['deck']), value: offset } : null,
    }
  }

  return {
    async upsertDeck(deck) {
      const { db, inTransaction: fenced } = await transactionHandle(payload, req)
      const now = clock()
      // In a request's transaction, a failed statement would abort it: the work is fenced by a
      // savepoint, so that the caller can go on (the row is repaired later) and commit. The fence
      // depends on the transaction having been found, not on the request naming one.
      if (fenced) await db.execute(sql`SAVEPOINT catalogue_upsert`)
      try {
        const [facts] = await factsOf(db, [deck], now)
        const entry = facts ? entryOf(facts, await storedMean(db), now) : null
        await writeRows(db, [deck], entry ? [entry] : [])
        if (fenced) await db.execute(sql`RELEASE SAVEPOINT catalogue_upsert`)
      } catch (error) {
        if (fenced) await db.execute(sql`ROLLBACK TO SAVEPOINT catalogue_upsert`)
        throw error
      }
    },

    async removeDeck(deck) {
      await (await database()).execute(sql`DELETE FROM catalogue_entries WHERE deck = ${deck}`)
    },

    async rebuildAll(batchSize) {
      const size = batchOf(batchSize)
      const db = await database()
      const now = clock()
      const started = await databaseNow(db)
      const mean = await siteMean(db, size)
      if (mean !== null) await putMeta(db, 'mean', mean)
      const totals = aggregates()
      let last = 0
      for (;;) {
        const ids = (
          await rowsOf(db, sql`SELECT id FROM decks WHERE id > ${last} ORDER BY id LIMIT ${size}`)
        ).map((row) => count(row['id']))
        if (ids.length === 0) break
        for (const entry of await reproject(db, ids, mean, now)) totals.add(entry)
        last = ids[ids.length - 1] ?? last
      }
      await totals.write(size)
      await storeSitemapPlan(db, options.sitemapEntriesPerPage)
      await putMeta(db, REPAIRED_KEY, started)
    },

    async refreshCounters(batchSize) {
      const size = batchOf(batchSize)
      const db = await database()
      const now = clock()
      const started = await databaseNow(db)
      const mean = await siteMean(db, size)
      if (mean !== null) await putMeta(db, 'mean', mean)
      // The repair: every deck whose own rows changed since the last run is rewritten (a write
      // path's catalogue write may have failed), `size` decks per statement.
      const from = await repairFrom(db)
      for (let after = 0; ;) {
        const ids = await changedDecks(db, from, after, size)
        if (ids.length === 0) break
        await reproject(db, ids, mean, now)
        after = ids[ids.length - 1] ?? after
      }
      const totals = aggregates()
      let last = 0
      for (;;) {
        const batch = await rowsOf(
          db,
          sql`SELECT deck, tags, languages, updated_at FROM catalogue_entries WHERE deck > ${last}
            ORDER BY deck LIMIT ${size}`,
        )
        if (batch.length === 0) break
        const ids = batch.map((row) => count(row['deck']))
        last = ids[ids.length - 1] ?? last
        // A row whose deck left the catalogue, or whose tags drifted, is rewritten from scratch.
        const drifted = await driftedRows(db, batch)
        if (drifted.size > 0)
          for (const entry of await reproject(db, [...drifted], mean, now)) totals.add(entry)
        const kept = batch.filter((row) => !drifted.has(count(row['deck'])))
        if (kept.length === 0) continue
        const counters = await countersOf(
          db,
          kept.map((row) => count(row['deck'])),
          now,
        )
        const updates = kept.map((row) => {
          const deck = count(row['deck'])
          const c = counters.get(deck) ?? {
            followers: 0,
            activeFollowers: 0,
            ratingCount: 0,
            ratingSum: 0,
          }
          const { average, ratingBayes, score } = ratingFields(
            c,
            mean,
            date(row['updated_at']),
            now,
          )
          totals.add({
            tags: strings(row['tags']),
            languages: strings(row['languages']),
            followers: c.followers,
          })
          return {
            deck,
            followers: c.followers,
            active_followers: c.activeFollowers,
            rating_count: c.ratingCount,
            rating_avg: average,
            rating_bayes: ratingBayes,
            score,
          }
        })
        await db.execute(sql`
          UPDATE catalogue_entries e SET followers = r.followers,
            active_followers = r.active_followers, rating_count = r.rating_count,
            rating_avg = r.rating_avg, rating_bayes = r.rating_bayes, score = r.score
          FROM jsonb_to_recordset(${JSON.stringify(updates)}::jsonb) AS r(deck integer,
            followers integer, active_followers integer, rating_count integer,
            rating_avg numeric, rating_bayes numeric, score double precision)
          WHERE e.deck = r.deck`)
      }
      await totals.write(size)
      await storeSitemapPlan(db, options.sitemapEntriesPerPage)
      await putMeta(db, REPAIRED_KEY, started)
    },

    async query(input) {
      const limit = Math.min(100, Math.max(1, Math.trunc(input.limit) || 20))
      const sort = Object.hasOwn(SORTS, input.sort) ? input.sort : 'relevant'
      const safe = { ...input, sort }
      const q = queryText(input.text)
      if (q === '') {
        const db = payload.db.drizzle
        const total = await cappedTotal(db, filtersOf(safe), EXACT_TOTAL, 'many')
        return keysetQuery(db, safe, limit, sql`catalogue_entries c`, total)
      }
      // In a transaction: the trigram threshold is set for it alone.
      return payload.db.drizzle.transaction((tx) =>
        searchQuery(tx as unknown as Db, safe, q, limit),
      )
    },

    async topTags(limit) {
      const size = Math.min(1000, Math.max(0, Math.trunc(limit) || 0))
      return (
        await rowsOf(
          payload.db.drizzle,
          sql`SELECT tag, label, decks, followers FROM tag_counts
            ORDER BY followers DESC, decks DESC, tag LIMIT ${size}`,
        )
      ).map(tagCountOf)
    },

    async tagInfo(slug) {
      const [row] = await rowsOf(
        payload.db.drizzle,
        sql`SELECT tag, label, decks, followers FROM tag_counts WHERE tag = ${clean(String(slug))}`,
      )
      return row ? tagCountOf(row) : null
    },

    async languages() {
      const [row] = await rowsOf(
        payload.db.drizzle,
        sql`SELECT value FROM catalogue_meta WHERE key = 'languages'`,
      )
      return strings(row?.['value'])
    },
  }
}
