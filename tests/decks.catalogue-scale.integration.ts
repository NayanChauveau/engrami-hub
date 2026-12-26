import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { sql } from '@payloadcms/db-postgres'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { payloadCatalogueIndex } from '../src/modules/decks/adapters/payload/catalogue-index'
import type {
  CatalogueQuery,
  CatalogueTotal,
} from '../src/modules/decks/application/catalogue-index'
import type { CatalogueSortKey, CursorKey } from '../src/modules/decks/domain/ranking'
import type { TagSlug } from '../src/modules/decks/domain/tags'
import { chooseHandle } from '../src/modules/decks/server'

// The catalogue at scale: 200,000 entries generated in the database, then every page shape the
// catalogue serves (each sort, tags, languages, text search, trigram fallback, deep keyset pages)
// runs through the adapter itself. Each statement the adapter sends is explained: it reads
// `catalogue_entries` through an index (a Seq Scan only for capping text-search candidates or a
// capped total), and the page answers in under 50 ms, median of 5 runs (a typo of a common word:
// DENSE_TYPO_BUDGET_MS). The rows are deleted at the end. Not in the default suite: a timed
// benchmark fails whenever the machine is loaded. Run it on demand with
// `ENGRAMI_SCALE_TEST=1 pnpm test --group=database`.
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const payload = await getPayload({ config })
const db = payload.db.drizzle
type Statement = ReturnType<typeof sql>
const rows = async (query: Statement) =>
  ((await db.execute(query)) as { rows: Record<string, unknown>[] }).rows
const index = payloadCatalogueIndex(payload)
const dialect = Reflect.get(db, 'dialect') as { sqlToQuery: (query: Statement) => { sql: string } }

const ENTRIES = 200_000
const BUDGET_MS = 50
// GitHub's shared runners ran these queries about twice as slowly as a developer machine (CI runs of
// 26 December 2026): there every budget is multiplied by RUNNER_FACTOR. The plan checks, which guard
// the query shapes, are the same everywhere.
const RUNNER_FACTOR = process.env['CI'] ? 3 : 1
const RUNS = 5
const u = randomUUID().slice(0, 6)
/** The tags of the seed: `t0` on one entry in five (a broad tag), the others spread. */
const tag = (n: number) => `scale-${u}-t${n}` as TagSlug
const WORDS = [
  'verbes',
  'histoire',
  'anatomie',
  'kanji',
  'capitales',
  'chimie',
  'grammaire',
  'droit',
  'biologie',
  'geographie',
  'musique',
  'physique',
  'medecine',
  'cuisine',
  'botanique',
  'astronomie',
  'economie',
  'philosophie',
  'litterature',
  'informatique',
  'statistique',
  'geologie',
  'zoologie',
  'peinture',
  'architecture',
  'mythologie',
  'politique',
  'sociologie',
  'linguistique',
  'pharmacologie',
  'chirurgie',
  'anglais',
  'espagnol',
  'allemand',
  'italien',
  'russe',
  'chinois',
  'arabe',
  'coreen',
  'latin',
]
const LANGUAGES = ['fr', 'en', 'de', 'es', 'it', 'ja', 'pt', 'nl']
const pgArray = (values: readonly string[]) => `{${values.map((v) => `"${v}"`).join(',')}}`

interface Node {
  'Node Type': string
  'Relation Name'?: string
  'Index Name'?: string
  'Index Cond'?: string
  Filter?: string
  Plans?: Node[]
  /** 0 for a node the executor never ran (`EXPLAIN ANALYZE`). */
  'Actual Loops'?: number
}
/** Every plan node of an `EXPLAIN (FORMAT JSON)` result. */
function nodesOf(plan: unknown): Node[] {
  const nodes: Node[] = []
  const walk = (node: unknown) => {
    if (typeof node !== 'object' || node === null) return
    if (Array.isArray(node)) {
      node.forEach(walk)
      return
    }
    const record = node as Record<string, unknown>
    if ('Node Type' in record) nodes.push(record as unknown as Node)
    Object.values(record).forEach(walk)
  }
  walk(plan)
  return nodes
}

/** The statements the adapter sends for `run`, in order (its pool and its transactions). */
async function statementsOf(run: () => Promise<unknown>): Promise<Statement[]> {
  const seen: Statement[] = []
  const execute = db.execute.bind(db)
  const transaction = db.transaction.bind(db)
  Object.assign(db, {
    execute: (query: Statement) => {
      seen.push(query)
      return execute(query)
    },
    transaction: (work: (tx: typeof db) => Promise<unknown>) =>
      transaction(async (tx) => {
        const inner = tx.execute.bind(tx)
        Object.assign(tx, {
          execute: (query: Statement) => {
            seen.push(query)
            return inner(query)
          },
        })
        return work(tx)
      }),
  })
  try {
    await run()
  } finally {
    Reflect.deleteProperty(db, 'execute')
    Reflect.deleteProperty(db, 'transaction')
  }
  assert.ok(!Object.hasOwn(db, 'execute') && !Object.hasOwn(db, 'transaction'), 'spy removed')
  return seen
}

/**
 * The plans of the statements, explained in one transaction as the adapter ran them: a
 * `set_config` (the trigram threshold) is run again, every other statement is explained.
 */
interface Plan {
  text: string
  nodes: Node[]
  /** The statement's execution time on the server, from `EXPLAIN ANALYZE`. */
  ms: number
}
async function plansOf(statements: Statement[]): Promise<Plan[]> {
  return db.transaction(async (tx) => {
    const plans: Plan[] = []
    for (const statement of statements) {
      const text = dialect.sqlToQuery(statement).sql
      // The transaction's own begin and commit.
      if (/^\s*(begin|commit|rollback)\b/i.test(text)) continue
      if (text.includes('set_config(')) {
        await tx.execute(statement)
        continue
      }
      const result = (await tx.execute(sql`EXPLAIN (ANALYZE, FORMAT JSON) ${statement}`)) as {
        rows: Record<string, unknown>[]
      }
      const plan: unknown = result.rows[0]?.['QUERY PLAN']
      const top: unknown = Array.isArray(plan) ? plan[0] : null
      const ms = Number(Reflect.get(Object(top), 'Execution Time'))
      plans.push({ text, nodes: nodesOf(plan), ms })
    }
    return plans
  })
}

const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0

interface Shape {
  name: string
  query: Partial<CatalogueQuery>
  /** The page statement reads `catalogue_entries` through one of these indexes. */
  page: string[]
  /** An exact text search: its statements may cap their candidates with a Seq Scan. */
  search?: boolean
  /** The page's total, when the shape pins it. */
  total?: CatalogueTotal
  /** The index whose condition holds the keyset's whole row comparison (deep pages). */
  keyset?: string
  /**
   * The typo fallback's candidates: `walk`, the (score DESC, deck DESC) index read in order
   * under a LIMIT, the near-match bitmap never run in the page; `bitmap`, the near matches from
   * the trigram bitmap (then read by key), the score index never read.
   */
  candidates?: 'walk' | 'bitmap'
  /** A budget of its own, instead of BUDGET_MS (see DENSE_TYPO_BUDGET_MS). */
  budget?: number
}

/**
 * A typo of a word one deck in ten holds (coordinator's rulings, task 12 fix rounds 1 and 2).
 * Its best 1,000 near matches by score cost two steps, each held down by a fixed cap, not by the
 * catalogue's size: a probe that rechecks up to SPARSE_NEAR + 1 = 5,001 near matches from the
 * trigram bitmap (measured 41 ms), then, past 5,000, a walk of the (score DESC, deck DESC) index
 * for at most WALK_ROWS = 15,000 rows, stopping at the 1,000th near match (9,522 rows rechecked at
 * about 7.8 µs, measured 104 ms). Median 138 ms on a developer machine (265 to 275 ms on GitHub's
 * runners, see RUNNER_FACTOR); 250 ms leaves room. The
 * fallback only runs when no deck has the words; fewer near matches are all taken from the bitmap
 * and sorted, at 50 ms.
 */
const DENSE_TYPO_BUDGET_MS = 250

/**
 * The capped total (`count(*)` over at most 10,001 rows) may read the table in order: with a broad
 * filter (a tag on one deck in five, a common word) the planner expects to meet 10,001 matches
 * within the first rows, which is cheaper than a bitmap of every match. Its work is bounded by
 * the cap, not by the catalogue.
 */
const CAPPED_TOTAL = /^\s*SELECT count\(\*\) AS n FROM \(SELECT 1 FROM catalogue_entries c WHERE /

const ask = (input: Partial<CatalogueQuery>) =>
  index.query({
    text: '',
    tags: [],
    languages: [],
    license: null,
    size: null,
    sort: 'relevant',
    after: null,
    before: null,
    limit: 20,
    ...input,
  })

let author: unknown = null
let customerId: number | null = null
try {
  // --- Seed: one author, 200,000 approved decks and their catalogue entries -------------------
  const customer = await payload.create({
    collection: 'customers',
    data: { authUserId: randomUUID(), email: `scale-${u}@example.test` },
  })
  customerId = customer.id
  await chooseHandle(payload, customer.id, `scale-${u}`)
  author = (await rows(sql`SELECT id FROM authors WHERE customer_id = ${customer.id}`))[0]?.['id']
  assert.ok(author)
  const seedStart = performance.now()
  await db.execute(sql`
    INSERT INTO decks (author_id, deck_id, status)
    SELECT ${author}, 'scale-' || g, 'approved' FROM generate_series(1, ${ENTRIES}) g`)
  // h(salt): a stable pseudo-random number in [0, 1) per entry.
  await db.execute(sql`
    WITH base AS (
      SELECT d.id AS deck, s.g,
        ${tag(0).slice(0, -1)}::text AS prefix, ${pgArray(WORDS)}::text[] AS words, ${pgArray(LANGUAGES)}::text[] AS langs,
        (hashtext(s.g || 'f')::bigint & 2147483647) / 2147483648.0 AS hf,
        (hashtext(s.g || 's')::bigint & 2147483647) / 2147483648.0 AS hs,
        (hashtext(s.g || 'r')::bigint & 2147483647) / 2147483648.0 AS hr,
        (hashtext(s.g || 'c')::bigint & 2147483647) / 2147483648.0 AS hc,
        (hashtext(s.g || 'u')::bigint & 2147483647) / 2147483648.0 AS hu,
        (hashtext(s.g || 'n')::bigint & 2147483647) / 2147483648.0 AS hn
      FROM decks d, LATERAL (SELECT substring(d.deck_id FROM 7)::int AS g) s
      WHERE d.author_id = ${author}
    ), shaped AS (
      SELECT b.*,
        -- 'xylophone' in 20 names (a rare word); every word of WORDS in one name in twenty.
        CASE WHEN b.g % 10000 = 7 THEN 'xylophone ' ELSE '' END
          || b.words[1 + b.g % 40] || ' ' || b.words[1 + (b.g / 40) % 40] || ' ' || b.g AS name,
        -- 'vocabulaire' in one description in four (a common word).
        CASE WHEN b.g % 4 = 0 THEN 'Vocabulaire essentiel, ' ELSE 'Cartes de revision, ' END
          || b.words[1 + (b.g / 1600) % 40] || ' et ' || b.words[1 + (b.g * 7) % 40]
          || ', avec exemples et notes.' AS description,
        ARRAY(SELECT DISTINCT t FROM unnest(ARRAY[
          b.prefix || (1 + b.g % 299),
          CASE WHEN b.g % 2 = 0 THEN b.prefix || (1 + (b.g * 7) % 299) END,
          CASE WHEN b.g % 5 = 0 THEN b.prefix || 0 END]) t
          WHERE t IS NOT NULL ORDER BY t) AS tags,
        ARRAY(SELECT DISTINCT l FROM unnest(ARRAY[b.langs[1 + b.g % 8],
          CASE WHEN b.g % 3 = 0 THEN b.langs[1 + (b.g / 8) % 8] END]) l
          WHERE l IS NOT NULL ORDER BY l) AS languages,
        floor(power(b.hf, 4) * 2000)::int AS followers,
        floor(power(b.hn, 2) * 8000)::int AS notes,
        now() - b.hc * 1500 * interval '1 day' AS created_at,
        'author' || (b.g % 20000) AS handle
      FROM base b
    )
    INSERT INTO catalogue_entries (deck, handle, deck_id, name, name_key, description, icon,
      license, homepage, editions, languages, tags, notes, size, followers, active_followers,
      rating_count, rating_avg, rating_bayes, created_at, updated_at, score, search, search_text)
    SELECT x.deck, x.handle, 'scale-' || x.g, x.name, lower(x.name), x.description, NULL,
      (ARRAY['CC-BY-4.0', 'CC-BY-SA-4.0', 'CC0-1.0', 'MIT'])[1 + x.g % 4],
      'https://example.test/' || x.g,
      jsonb_build_array(jsonb_build_object('code', x.languages[1], 'name', x.name,
        'description', x.description, 'icon', NULL, 'languages', x.languages, 'notes', x.notes)),
      x.languages, x.tags, x.notes, x.notes::bigint * 1000, x.followers, x.followers / 2,
      floor(x.hr * 50)::int, round((1 + 4 * x.hr)::numeric, 2), round((3 + 2 * x.hr)::numeric, 6),
      x.created_at, x.created_at + x.hu * (now() - x.created_at),
      ln(1 + x.followers / 2) + 0.5 * ln(1 + x.followers) + 0.3 * x.hs,
      setweight(to_tsvector('simple', x.name), 'A')
        || setweight(to_tsvector('simple', array_to_string(x.tags, ' ')), 'B')
        || setweight(to_tsvector('simple', lower(x.description)), 'C')
        || setweight(to_tsvector('simple', x.handle), 'D'),
      lower(x.name || E'\n' || x.description)
    FROM shaped x`)
  // The statistics and visibility map autovacuum keeps on a live catalogue.
  await db.execute(sql`VACUUM (ANALYZE) catalogue_entries`)
  await db.execute(sql`VACUUM (ANALYZE) decks`)
  const seedMs = performance.now() - seedStart
  const [{ n } = {}] = await rows(
    sql`SELECT count(*)::int AS n FROM catalogue_entries WHERE deck_id LIKE 'scale-%'`,
  )
  assert.ok(Number(n) >= ENTRIES, `${String(n)} entries seeded`)

  // --- Deep cursors, read from the table in each sort's own order -----------------------------
  const keyAt = async (sort: CatalogueSortKey, column: string, order: string, offset: number) => {
    const [row] = await rows(sql`
      SELECT deck, ${sql.raw(column)} AS value FROM catalogue_entries
      ORDER BY ${sql.raw(order)} OFFSET ${offset} LIMIT 1`)
    assert.ok(row, `a row at ${offset} for ${sort}`)
    const value = sort === 'name' ? String(row['value']) : Number(row['value'])
    return { deck: Number(row['deck']), value } satisfies CursorKey
  }
  const deepScore = await keyAt('relevant', 'score', 'score DESC, deck DESC', 100_000)
  // Past 180,000 entries in follower order: inside the large tie group of entries without one.
  const deepFollowers = await keyAt('followers', 'followers', 'followers DESC, deck DESC', 190_000)
  assert.equal(deepFollowers.value, 0, 'the deep followers cursor sits in the tie group')
  const deepName = await keyAt('name', 'name_key', 'name_key COLLATE "und-x-icu", deck', 150_000)

  const sortIndex: Record<CatalogueSortKey, string> = {
    relevant: 'catalogue_entries_score_idx',
    followers: 'catalogue_entries_followers_idx',
    rating: 'catalogue_entries_rating_bayes_idx',
    newest: 'catalogue_entries_created_at_idx',
    updated: 'catalogue_entries_updated_at_idx',
    name: 'catalogue_entries_name_key_idx',
    size: 'catalogue_entries_size_idx',
  }
  const shapes: Shape[] = [
    ...(Object.keys(sortIndex) as CatalogueSortKey[]).map((sort) => ({
      name: `browse, sort ${sort}`,
      query: { sort },
      page: [sortIndex[sort]],
    })),
    {
      name: 'one broad tag (1 in 5)',
      query: { tags: [tag(0)] },
      page: ['catalogue_entries_score_idx', 'catalogue_entries_tags_idx'],
    },
    {
      name: 'one narrow tag',
      query: { tags: [tag(17)] },
      page: ['catalogue_entries_score_idx', 'catalogue_entries_tags_idx'],
    },
    {
      name: 'two tags + language',
      query: { tags: [tag(0), tag(17)], languages: ['ja'] },
      page: [
        'catalogue_entries_score_idx',
        'catalogue_entries_tags_idx',
        'catalogue_entries_languages_idx',
      ],
    },
    {
      name: 'text, common word',
      query: { text: 'vocabulaire' },
      page: ['catalogue_entries_score_idx', 'catalogue_entries_search_idx'],
      search: true,
      total: 'many',
    },
    {
      name: 'text, rare word',
      query: { text: 'xylophone' },
      page: ['catalogue_entries_search_idx'],
      search: true,
      total: 20,
    },
    {
      name: 'trigram fallback, rare word',
      query: { text: 'xylophnoe' },
      page: ['catalogue_entries_pkey'],
      total: 20,
      candidates: 'bitmap',
    },
    {
      name: 'trigram fallback, common word',
      query: { text: 'anatomei' },
      page: ['catalogue_entries_score_idx'],
      total: 'over-cap',
      candidates: 'walk',
      budget: DENSE_TYPO_BUDGET_MS,
    },
    {
      // About 1 entry in 20 of the broad tag (about 2,000) is near `anatomei`: past the cap,
      // but too sparse along the score order to walk it.
      name: 'broad tag + common typo',
      query: { tags: [tag(0)], text: 'anatomei' },
      page: ['catalogue_entries_pkey'],
      total: 'over-cap',
      candidates: 'bitmap',
    },
    {
      // A typo common in the catalogue, rare within a narrow tag (about 1,000 entries).
      name: 'narrow tag + common typo',
      query: { tags: [tag(17)], text: 'anatomei' },
      page: ['catalogue_entries_pkey'],
      candidates: 'bitmap',
    },
    {
      // A rare typo within a tag: `xylophone` is in entry 7's name, whose tag is t8.
      name: 'tag + rare typo (sparse)',
      query: { tags: [tag(8)], text: 'xylophnoe' },
      page: ['catalogue_entries_pkey'],
      candidates: 'bitmap',
    },
    {
      name: 'deep page, sort relevant (100,000th)',
      query: { after: deepScore },
      page: ['catalogue_entries_score_idx'],
      keyset: 'catalogue_entries_score_idx',
    },
    {
      name: 'deep page, followers tie group (190,000th)',
      query: { sort: 'followers', after: deepFollowers },
      page: ['catalogue_entries_followers_idx'],
      keyset: 'catalogue_entries_followers_idx',
    },
    {
      name: 'deep page backward, sort name (150,000th)',
      query: { sort: 'name', before: deepName },
      page: ['catalogue_entries_name_key_idx'],
      keyset: 'catalogue_entries_name_key_idx',
    },
  ]

  const report: string[] = []
  const failures: string[] = []
  for (const shape of shapes) {
    const statements = await statementsOf(() => ask(shape.query))
    const plans = await plansOf(statements)
    const page = plans[plans.length - 1]
    assert.ok(page, `${shape.name}: a page statement`)
    const own = (nodes: Node[]) =>
      nodes.filter(
        (node) =>
          node['Relation Name'] === 'catalogue_entries' ||
          node['Index Name']?.startsWith('catalogue_entries_'),
      )
    for (const plan of plans)
      for (const node of own(plan.nodes))
        if (node['Node Type'] === 'Seq Scan' && !shape.search && !CAPPED_TOTAL.test(plan.text))
          failures.push(`${shape.name}: Seq Scan on catalogue_entries in ${plan.text}`)
    const pageIndexes = own(page.nodes).flatMap((node) => node['Index Name'] ?? [])
    if (!pageIndexes.some((name) => shape.page.includes(name)))
      failures.push(
        `${shape.name}: page reads ${pageIndexes.join(', ') || 'no index'}, expected one of ${shape.page.join(', ')}`,
      )
    if (shape.keyset) {
      const scan = page.nodes.find((node) => node['Index Name'] === shape.keyset)
      if (!scan || !String(scan['Index Cond']).includes('deck') || scan.Filter !== undefined)
        failures.push(`${shape.name}: the keyset is not one index condition on ${shape.keyset}`)
    }
    if (shape.candidates) {
      const ran = (node: Node) => (node['Actual Loops'] ?? 0) > 0
      const all = plans.flatMap((plan) => plan.nodes)
      const walked = page.nodes.some(
        (node) =>
          node['Node Type'] === 'Limit' &&
          node.Plans?.[0]?.['Node Type'] === 'Index Scan' &&
          node.Plans[0]['Index Name'] === 'catalogue_entries_score_idx' &&
          ran(node.Plans[0]),
      )
      const pageBitmap = page.nodes.some(
        (node) => node['Node Type'].startsWith('Bitmap') && ran(node),
      )
      const trigramBitmap = all.some(
        (node) =>
          node['Index Name'] === 'catalogue_entries_search_text_trgm_idx' &&
          node['Node Type'] === 'Bitmap Index Scan' &&
          ran(node),
      )
      const scoreScan = all.some(
        (node) => node['Index Name'] === 'catalogue_entries_score_idx' && ran(node),
      )
      if (shape.candidates === 'walk' ? !walked || pageBitmap : !trigramBitmap || scoreScan)
        failures.push(`${shape.name}: the candidates are not read by ${shape.candidates}`)
    }
    // Warm, then the median of five runs of the whole page (its total and its rows).
    const first = await ask(shape.query)
    assert.ok(first.rows.length > 0, `${shape.name}: rows`)
    if (shape.total !== undefined) assert.equal(first.total, shape.total, `${shape.name}: total`)
    const times: number[] = []
    for (let run = 0; run < RUNS; run++) {
      const start = performance.now()
      await ask(shape.query)
      times.push(performance.now() - start)
    }
    const ms = median(times)
    if (ms >= (shape.budget ?? BUDGET_MS) * RUNNER_FACTOR)
      failures.push(`${shape.name}: median ${ms.toFixed(1)} ms`)
    const summary = plans
      .map((plan) =>
        own(plan.nodes)
          .map(
            (node) => `${node['Node Type']}${node['Index Name'] ? ` ${node['Index Name']}` : ''}`,
          )
          .join(' + ')
          .concat(` (${plan.ms.toFixed(1)} ms)`),
      )
      .join(' | ')
    report.push(
      `  ${shape.name.padEnd(44)} ${ms.toFixed(1).padStart(6)} ms  total ${String(first.total).padEnd(5)} ${summary}`,
    )
  }
  console.log(
    `decks.catalogue-scale.integration: ${ENTRIES} entries seeded in ${(seedMs / 1000).toFixed(1)} s\n${report.join('\n')}`,
  )
  assert.deepEqual(failures, [], failures.join('\n'))
  console.log('decks.catalogue-scale.integration: ok')
} finally {
  // The seeded decks go, their entries with them (ON DELETE CASCADE), and the statistics follow,
  // so that the next database tests plan on the table as it was; then the author and its
  // account. (The runner creates the stage's database afresh for each run.)
  if (author !== null && author !== undefined) {
    await db.execute(sql`DELETE FROM decks WHERE author_id = ${author}`)
    await db.execute(sql`VACUUM (ANALYZE) catalogue_entries`)
    await db.execute(sql`VACUUM (ANALYZE) decks`)
  }
  try {
    if (author !== null && author !== undefined)
      await db.execute(sql`DELETE FROM authors WHERE id = ${author}`)
  } finally {
    if (customerId !== null)
      await payload.delete({ collection: 'customers', id: customerId, overrideAccess: true })
    await payload.destroy()
  }
}
process.exit(0)
