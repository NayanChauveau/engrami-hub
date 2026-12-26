import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import {
  keysetSql,
  payloadCatalogueIndex,
} from '../src/modules/decks/adapters/payload/catalogue-index'
import { sitemapService } from '../src/modules/decks/application/sitemap'
import { payloadSitemapSource } from '../src/modules/decks/adapters/payload/sitemap-source'
import { payloadRatingsStore } from '../src/modules/decks/adapters/payload/ratings-store'
import type { CatalogueQuery, CatalogueRow } from '../src/modules/decks/application/catalogue-index'
import { bayesian, relevance, type CatalogueSortKey } from '../src/modules/decks/domain/ranking'
import type { TagSlug } from '../src/modules/decks/domain/tags'
import {
  approveDeck,
  chooseHandle,
  createDeck,
  followEdition,
  hideDeck,
  unfollowEdition,
} from '../src/modules/decks/server'
import { editionAddress } from '../src/modules/decks/domain/serving'
import { ratings as ratingsUseCases, tags as tagsUseCases } from '../src/modules/decks/composition'
import { catalogueDeck } from './support/catalogue-seed'

// The catalogue's read model on the real database: a row mirrors its deck's collections, only
// approved decks have one, every sort pages through ties without skipping or repeating a deck,
// filters combine, any typed text is searched without an error, and the total is capped.
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const payload = await getPayload({ config })
const db = payload.db.drizzle
const rows = async (query: ReturnType<typeof sql>) =>
  ((await db.execute(query)) as { rows: Record<string, unknown>[] }).rows
// One clock for the whole test: rows written at different moments get the same freshness.
const NOW = new Date()
const index = payloadCatalogueIndex(payload, undefined, { clock: () => NOW })
const ratings = payloadRatingsStore(payload)
const u = randomUUID().slice(0, 6)
const MAIN = `idx-${u}` as TagSlug
const OTHER = `idx-two-${u}` as TagSlug
const SEED = catalogueDeck({ id: 'verbes', edition: 'fr', version: 'v1' }).deck

/** A signed-in account with a public handle (`authors` entry). */
async function person(label: string) {
  const customer = await payload.create({
    collection: 'customers',
    data: {
      authUserId: randomUUID(),
      email: `${label}-${u}-${randomUUID().slice(0, 6)}@example.test`,
    },
  })
  const handle = `${label}-${u}-${randomUUID().slice(0, 4)}`
  await chooseHandle(payload, customer.id, handle)
  const author = (
    await payload.find({
      collection: 'authors',
      where: { customer: { equals: customer.id } },
      overrideAccess: true,
    })
  ).docs[0]
  assert.ok(author)
  return { id: customer.id, nameId: author.id, handle }
}

interface EditionSeed {
  code: string
  name?: string
  description?: string | null
  languages?: string[]
  notes?: number
  size?: number
  license?: string
  receivedAt?: Date
}

/** An approved deck of its own author, its editions each with one published version. */
async function seedDeck(options: {
  label: string
  tags?: string[]
  editions: EditionSeed[]
  approvedAt?: Date
  approve?: boolean
}) {
  const owner = await person(options.label)
  const { deck } = await createDeck(payload, owner.id, 'deck', options.tags ?? [MAIN])
  const editions: number[] = []
  for (const seed of options.editions) {
    const edition = await payload.create({
      collection: 'editions',
      data: { deck: deck.id, code: seed.code },
    })
    const version = await payload.create({
      collection: 'versions',
      data: {
        edition: edition.id,
        version: 'v1',
        receivedAt: (seed.receivedAt ?? new Date('2026-12-01T00:00:00Z')).toISOString(),
        summary: {
          name: seed.name ?? SEED.name,
          description: seed.description === undefined ? SEED.description : seed.description,
          languages: seed.languages ?? [seed.code],
          license: seed.license ?? 'CC-BY-4.0',
          homepage: 'https://example.test/verbes',
          icon: '📚',
          notes: seed.notes ?? 2,
          size: seed.size ?? 1000,
        },
        files: { 'deck.json': { sha256: 'a'.repeat(64), size: 10 } },
        deckJsonSha256: 'a'.repeat(64),
      },
    })
    await payload.update({
      collection: 'editions',
      id: edition.id,
      data: { latestVersion: version.id },
    })
    editions.push(edition.id)
  }
  if (options.approve !== false) await approveDeck(payload, deck.id)
  if (options.approvedAt)
    await db.execute(
      sql`UPDATE decks SET approved_at = ${options.approvedAt.toISOString()} WHERE id = ${deck.id}`,
    )
  await index.upsertDeck(deck.id)
  return { id: deck.id, owner, editions }
}

const entry = async (deck: number) =>
  (await rows(sql`SELECT * FROM catalogue_entries WHERE deck = ${deck}`))[0] ?? null

const ask = (input: Partial<CatalogueQuery>) =>
  index.query({
    text: '',
    tags: [MAIN],
    languages: [],
    license: null,
    size: null,
    sort: 'relevant',
    after: null,
    before: null,
    limit: 20,
    ...input,
  })
const decksOf = (list: readonly CatalogueRow[]) => list.map((row) => row.deck)

const must = <T>(value: T | null | undefined): T => {
  if (value === null || value === undefined) throw new Error('missing')
  return value
}
const seeded: number[] = []
try {
  // A known site-wide mean for the rows written by upsertDeck.
  await db.execute(sql`
    INSERT INTO catalogue_meta (key, value) VALUES ('mean', '4'::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`)

  // --- upsertDeck mirrors the collections ---------------------------------------------------
  const main = await seedDeck({
    label: 'idx-main',
    tags: [MAIN, OTHER],
    editions: [
      { code: 'fr', languages: ['fr-FR'], notes: 600, size: 5000 },
      {
        code: 'en',
        name: 'Irregular forms',
        description: 'Forms that break the rules.',
        languages: ['en', 'fr'],
        notes: 650,
        size: 7000,
        receivedAt: new Date('2026-12-10T00:00:00Z'),
      },
    ],
  })
  seeded.push(main.id)
  const [fan, idle, rater1, rater2, hiddenRater] = await Promise.all(
    ['idx-fan', 'idx-idle', 'idx-r1', 'idx-r2', 'idx-r3'].map(person),
  )
  assert.ok(fan && idle && rater1 && rater2 && hiddenRater)
  const follow = (customer: number, edition: number | undefined) =>
    payload.create({
      collection: 'follows',
      data: { customer, edition: edition ?? 0 },
      overrideAccess: true,
    })
  // The fan follows both editions (counts once) and used a device yesterday; idle used one long
  // ago; the author follows their own deck and used a device today (counts for nothing).
  await follow(fan.id, main.editions[0])
  await follow(fan.id, main.editions[1])
  await follow(idle.id, main.editions[0])
  await follow(main.owner.id, main.editions[0])
  const device = (customer: number, daysAgo: number) =>
    db.execute(sql`
      INSERT INTO device_tokens (customer_id, token_hash, name, last_used_at)
      VALUES (${customer}, ${randomUUID()}, 'Anki', now() - ${`${daysAgo} days`}::interval)`)
  await device(fan.id, 1)
  await device(idle.id, 200)
  await device(main.owner.id, 0)
  await ratings.save({
    subject: main.id,
    person: rater1.id,
    nameId: rater1.nameId,
    stars: 5,
    body: '',
    at: new Date(),
  })
  await ratings.save({
    subject: main.id,
    person: rater2.id,
    nameId: rater2.nameId,
    stars: 3,
    body: '',
    at: new Date(),
  })
  await ratings.save({
    subject: main.id,
    person: hiddenRater.id,
    nameId: hiddenRater.nameId,
    stars: 1,
    body: '',
    at: new Date(),
  })
  await db.execute(sql`
    UPDATE ratings SET hidden = true, hidden_reason = 'spam'
    WHERE subject_id = ${main.id} AND person_id = ${hiddenRater.id}`)
  await index.upsertDeck(main.id)

  const row = await entry(main.id)
  assert.ok(row, 'an approved deck has a row')
  assert.equal(row['name'], 'Irregular forms', 'the display edition is the first by code (en)')
  assert.equal(row['handle'], main.owner.handle)
  assert.equal(row['deck_id'], 'deck')
  assert.equal(row['license'], 'CC-BY-4.0')
  assert.equal(row['notes'], 650)
  assert.equal(Number(row['size']), 7000)
  assert.deepEqual(row['languages'], ['en', 'fr'])
  assert.deepEqual(row['tags'], [MAIN, OTHER].sort())
  assert.deepEqual(
    (row['editions'] as { code: string; name: string }[]).map((e) => [e.code, e.name]),
    [
      ['en', 'Irregular forms'],
      ['fr', SEED.name],
    ],
  )
  assert.equal(row['followers'], 2, 'fan and idle, the author not counted')
  assert.equal(row['active_followers'], 1, 'only the fan used a device within 90 days')
  assert.equal(row['rating_count'], 2, 'visible reviews only')
  assert.equal(Number(row['rating_avg']), 4)
  const bayes = bayesian({ sum: 8, count: 2, mean: 4 })
  assert.ok(Math.abs(Number(row['rating_bayes']) - bayes) < 1e-6)
  const updatedAt = new Date(String(row['updated_at']))
  assert.equal(updatedAt.toISOString(), '2026-12-10T00:00:00.000Z', 'latest version on any edition')
  const expectedScore = relevance({
    activeFollowers: 1,
    followers: 2,
    ratingBayes: bayes,
    ratingCount: 2,
    mean: 4,
    daysSinceUpdate: (NOW.getTime() - updatedAt.getTime()) / 86_400_000,
  })
  assert.ok(Math.abs(Number(row['score']) - expectedScore) < 1e-3, `score ${String(row['score'])}`)
  // Every edition's name is searched, folded: the French name finds the deck too.
  assert.deepEqual(decksOf((await ask({ text: 'IRRÉGULIERS' })).rows), [main.id])
  assert.deepEqual(decksOf((await ask({ text: 'irregular' })).rows), [main.id])

  // A pending deck has no row.
  const pending = await seedDeck({
    label: 'idx-pending',
    editions: [{ code: 'fr' }],
    approve: false,
  })
  seeded.push(pending.id)
  assert.equal(await entry(pending.id), null, 'pending: no row')

  // --- Review Focus 1: hidden, then shown again ---------------------------------------------
  await hideDeck(payload, main.id, 'test')
  await index.upsertDeck(main.id)
  assert.equal(await entry(main.id), null, 'hidden: row removed')
  assert.ok(!decksOf((await ask({})).rows).includes(main.id))
  await approveDeck(payload, main.id)
  await index.upsertDeck(main.id)
  assert.ok(await entry(main.id), 'approved again: row back')
  await index.removeDeck(main.id)
  assert.equal(await entry(main.id), null, 'removeDeck')
  await index.upsertDeck(main.id)

  // --- The sitemap reads this model: approved, visible decks only; tags holding a deck --------
  // `refreshCounters` stores the page boundaries (catalogue_meta), pages read them: no count and no
  // offset at request time. Three entries a page here (`sitemapEntriesPerPage`).
  {
    const small = payloadCatalogueIndex(payload, undefined, {
      clock: () => NOW,
      sitemapEntriesPerPage: 3,
    })
    const source = payloadSitemapSource(payload)
    await db.execute(sql`DELETE FROM catalogue_meta WHERE key = 'sitemap'`)
    assert.equal(await source.plan(), null, 'no plan before a refresh')
    await small.refreshCounters()
    const plan = await source.plan()
    assert.ok(plan, 'refreshCounters stores the plan')
    assert.equal(plan.perPage, 3)
    const keys = (await rows(sql`SELECT deck FROM catalogue_entries ORDER BY deck`)).map((row) =>
      Number(row['deck']),
    )
    const slugs = (await rows(sql`SELECT tag FROM tag_counts WHERE decks >= 1 ORDER BY tag`)).map(
      (row) => String(row['tag']),
    )
    assert.equal(plan.decks, keys.length)
    assert.equal(plan.tags, slugs.length)
    assert.deepEqual(
      plan.ends,
      [...keys, ...slugs].filter((_, at) => (at + 1) % 3 === 0),
      'the key closing each page, decks then tags',
    )
    // Reading every page by its stored boundary lists each deck once, in order, then the tags.
    const service = sitemapService(source)
    const listed: string[] = []
    for (let n = 1; n <= (await service.pageCount()); n++)
      for (const entry of (await service.page(n)) ?? [])
        listed.push(entry.kind === 'deck' ? `d${entry.key}` : `t${entry.slug}`)
    assert.deepEqual(listed, [...keys.map((key) => `d${key}`), ...slugs.map((slug) => `t${slug}`)])
    assert.ok(keys.includes(main.id), 'an approved deck is listed')
    assert.ok(!keys.includes(pending.id), 'a pending deck is not listed')
    // Hidden: the row goes, and the next refresh drops the deck from the plan and the pages.
    await hideDeck(payload, main.id, 'test')
    await index.upsertDeck(main.id)
    await small.refreshCounters()
    assert.ok(
      !(await source.decksAfter(null, 1000)).some((deck) => deck.key === main.id),
      'a hidden deck is not listed',
    )
    await approveDeck(payload, main.id)
    await index.upsertDeck(main.id)
    await small.refreshCounters()
    assert.ok((await source.decksAfter(null, 1000)).some((deck) => deck.key === main.id))
    // A range read after a stored key; the tags in the primary key's own order.
    const [first] = keys
    assert.deepEqual(
      (await source.decksAfter(first ?? null, 1)).map((deck) => deck.key),
      [keys[1]],
    )
    assert.deepEqual(await source.tagsAfter(null, 1000), slugs)
    // A stale plan: after the refresh, a deck and a tag go and a tag sorts into the middle of a
    // page. Every page stays within the cap and no entry is on two pages.
    {
      const stored = await source.plan()
      assert.ok(stored)
      const victim = keys[Math.min(1, keys.length - 1)]
      await db.execute(sql`DELETE FROM catalogue_entries WHERE deck = ${victim}`)
      if (slugs[0]) await db.execute(sql`DELETE FROM tag_counts WHERE tag = ${slugs[0]}`)
      for (const slug of ['aaa-mid', 'zzz-mid', `${slugs[1] ?? 'm'}-x`])
        await db.execute(
          sql`INSERT INTO tag_counts (tag, label, decks, followers) VALUES (${slug}, ${slug}, 1, 0)
            ON CONFLICT (tag) DO NOTHING`,
        )
      const stale: string[] = []
      for (let n = 1; n <= (await service.pageCount()); n++) {
        const page = (await service.page(n)) ?? []
        assert.ok(page.length <= 3, `page ${n} within the cap`)
        stale.push(
          ...page.map((entry) => (entry.kind === 'deck' ? `d${entry.key}` : `t${entry.slug}`)),
        )
      }
      assert.equal(new Set(stale).size, stale.length, 'no entry on two pages')
      assert.ok(!stale.includes(`d${victim}`))
      await db.execute(
        sql`DELETE FROM tag_counts WHERE tag IN ('aaa-mid', 'zzz-mid', ${`${slugs[1] ?? 'm'}-x`})`,
      )
      await small.refreshCounters()
    }
    // The rebuild stores it too.
    await db.execute(sql`DELETE FROM catalogue_meta WHERE key = 'sitemap'`)
    await small.rebuildAll()
    assert.ok(await source.plan(), 'rebuildAll stores the plan')
  }

  // --- Review Focus 4: every sort pages through ties ----------------------------------------
  // Seven more decks of MAIN: pairs share their name, size, approval, update and (no followers,
  // no ratings) score, so every sort meets ties.
  const when = (day: number) => new Date(Date.UTC(2026, 10, day))
  const plan = [
    { name: 'Alpha', size: 300, day: 1 },
    { name: 'Alpha', size: 300, day: 1 },
    { name: 'Beta', size: 200, day: 2 },
    { name: 'beta', size: 200, day: 2 },
    { name: 'Élan', size: 100, day: 3 },
    { name: 'Elan', size: 100, day: 3 },
    { name: 'Zèbre', size: 50, day: 4 },
  ]
  for (const [n, spec] of plan.entries()) {
    const deck = await seedDeck({
      label: `idx-s${n}`,
      editions: [
        {
          code: 'de',
          name: spec.name,
          description: null,
          size: spec.size,
          receivedAt: when(spec.day),
        },
      ],
      approvedAt: when(spec.day),
    })
    seeded.push(deck.id)
  }
  const sorts: CatalogueSortKey[] = [
    'relevant',
    'followers',
    'rating',
    'newest',
    'updated',
    'name',
    'size',
  ]
  for (const sort of sorts) {
    const all = await ask({ sort, limit: 100 })
    assert.equal(all.rows.length, 8, `${sort}: all of MAIN`)
    assert.equal(all.next, null)
    assert.equal(all.previous, null)
    assert.equal(new Set(decksOf(all.rows)).size, 8)
    // Forward three at a time: the same order, nothing skipped or repeated.
    const forward: number[] = []
    let page = await ask({ sort, limit: 3 })
    const pages = [page]
    forward.push(...decksOf(page.rows))
    while (page.next) {
      page = await ask({ sort, limit: 3, after: page.next })
      pages.push(page)
      forward.push(...decksOf(page.rows))
    }
    assert.deepEqual(forward, decksOf(all.rows), `${sort}: forward pages`)
    assert.equal(pages.length, 3)
    assert.equal(pages[0]?.previous, null)
    // Backward from the last page: the same pages again.
    const backward: number[][] = [decksOf(page.rows)]
    while (page.previous) {
      page = await ask({ sort, limit: 3, before: page.previous })
      backward.unshift(decksOf(page.rows))
    }
    assert.deepEqual(backward.flat(), decksOf(all.rows), `${sort}: backward pages`)
    assert.deepEqual(backward[0], decksOf(pages[0].rows), `${sort}: back to the first page`)
  }
  // The orders themselves.
  const names = (await ask({ sort: 'name', limit: 100 })).rows.map((r) => r.name)
  const nameKeys = names.map((name) => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase())
  assert.deepEqual(nameKeys, [...nameKeys].sort(), 'name: folded alphabetical')
  const sizes = (await ask({ sort: 'size', limit: 100 })).rows.map((r) => r.size)
  assert.deepEqual(
    sizes,
    [...sizes].sort((a, b) => b - a),
    'size: largest first',
  )
  const newest = (await ask({ sort: 'newest', limit: 100 })).rows.map((r) => r.createdAt.getTime())
  assert.deepEqual(
    newest,
    [...newest].sort((a, b) => b - a),
  )
  const relevant = (await ask({ limit: 100 })).rows
  assert.equal(relevant[0]?.deck, main.id, 'followers and ratings rank first')
  assert.deepEqual(
    relevant.map((r) => r.score),
    relevant.map((r) => r.score).sort((a, b) => b - a),
  )

  // Stale or tampered cursors: the first page, never an error.
  const first = decksOf((await ask({ limit: 3 })).rows)
  for (const cursor of [
    { deck: 2 ** 40, value: -1e12 },
    { deck: 1, value: 1e300 },
    { deck: 1, value: 'text' },
    { deck: 3, value: 1.5 },
  ])
    for (const sort of sorts) {
      const at = await ask({ sort, limit: 3, after: cursor })
      const before = await ask({ sort, limit: 3, before: cursor })
      const firstOfSort = decksOf((await ask({ sort, limit: 3 })).rows)
      for (const result of [at, before])
        assert.ok(result.rows.length > 0, `${sort} ${JSON.stringify(cursor)}: a page`)
      if (cursor.deck === 2 ** 40 && sort === 'relevant')
        assert.deepEqual(decksOf(at.rows), first, 'past the end: the first page')
      assert.ok(firstOfSort.length === 3)
    }
  await ask({ sort: 'name', after: { deck: 1, value: 'a\u0000b' } })
  await ask({ sort: 'newest', after: { deck: 1, value: 1e20 } })

  // --- Filters combine ------------------------------------------------------------------------
  assert.deepEqual(decksOf((await ask({ tags: [MAIN, OTHER] })).rows), [main.id])
  // A page's rows carry each tag's label, in the order of its slugs, read from `tags` at query time.
  await db.execute(sql`UPDATE tags SET label = ${'Idx deux'} WHERE slug = ${OTHER}`)
  const [labelled] = (await ask({ tags: [MAIN, OTHER] })).rows
  assert.ok(labelled)
  assert.deepEqual(
    labelled.tagLabels,
    labelled.tags.map((tag) => (tag === OTHER ? 'Idx deux' : String(tag))),
  )
  assert.deepEqual(decksOf((await ask({ languages: ['en'] })).rows), [main.id])
  assert.equal((await ask({ languages: ['de'] })).rows.length, 7)
  assert.equal((await ask({ languages: ['de', 'en'] })).rows.length, 8)
  assert.deepEqual(decksOf((await ask({ size: 'medium' })).rows), [main.id], '650 notes')
  assert.equal((await ask({ size: 'small' })).rows.length, 7)
  assert.equal((await ask({ size: 'large' })).rows.length, 0)
  assert.equal(
    (await ask({ license: 'CC-BY-4.0', languages: ['de'], size: 'small' })).rows.length,
    7,
  )
  assert.equal((await ask({ license: 'MIT' })).rows.length, 0)
  assert.equal((await ask({ tags: [OTHER], size: 'small' })).rows.length, 0)
  assert.equal((await ask({})).total, 8)

  // --- Review Focus 5: any text, never an error; empty means browse ---------------------------
  const browse = decksOf((await ask({})).rows)
  for (const text of [
    '',
    '   ',
    '?!…;:,',
    'x'.repeat(150),
    'a & | !b',
    '"unterminated',
    "l'été",
    '\\:*()<->',
    'a\u0000b',
    '-',
  ])
    await ask({ text })
  assert.deepEqual(decksOf((await ask({ text: '' })).rows), browse)
  assert.deepEqual(
    decksOf((await ask({ text: ' ?!…;:, ' })).rows),
    browse,
    'punctuation only: browse',
  )
  assert.deepEqual(decksOf((await ask({ text: 'alpha' })).rows).length, 2)
  // Trigram fallback: no deck has the word « verbs », the near spelling still finds them.
  const fallback = await ask({ text: 'verbs irreguliers', tags: [] })
  assert.ok(decksOf(fallback.rows).includes(main.id), 'trigram fallback')
  // Text search pages through its candidates too.
  const zebra = await ask({ text: 'zebre' })
  assert.equal(zebra.rows[0]?.name, 'Zèbre')
  const searched = await ask({ text: 'alpha', limit: 1 })
  assert.ok(searched.next)
  const second = await ask({ text: 'alpha', limit: 1, after: searched.next })
  assert.equal(second.rows.length, 1)
  assert.notEqual(second.rows[0]?.deck, searched.rows[0]?.deck)
  assert.equal(second.next, null)
  assert.ok(second.previous)
  assert.deepEqual(
    decksOf((await ask({ text: 'alpha', limit: 1, before: second.previous })).rows),
    decksOf(searched.rows),
  )
  assert.equal((await ask({ text: 'alpha', sort: 'name', limit: 100 })).rows.length, 2)

  // --- rebuildAll gives the rows upsertDeck wrote; refreshCounters recomputes the counters -----
  const snapshot = async () =>
    rows(sql`SELECT deck, handle, name, name_key, editions, languages, tags, notes, size, followers,
      active_followers, rating_count, rating_avg, search::text AS search, search_text, created_at,
      updated_at FROM catalogue_entries WHERE deck = ANY(${`{${seeded.join(',')}}`}::int[]) ORDER BY deck`)
  const before = await snapshot()
  // A deck hidden behind the index's back is repaired by the rebuild.
  const strayHide = seeded[seeded.length - 1] ?? 0
  await db.execute(sql`UPDATE decks SET status = 'hidden' WHERE id = ${strayHide}`)
  await index.rebuildAll(3)
  const after = await snapshot()
  assert.deepEqual(
    after,
    before.filter((r) => r['deck'] !== strayHide),
    'rebuild = upserts',
  )
  await db.execute(sql`UPDATE decks SET status = 'approved' WHERE id = ${strayHide}`)
  await index.upsertDeck(strayHide)

  // The idle follower uses a device again: refreshCounters counts them.
  await device(idle.id, 0)
  await index.refreshCounters(2)
  const refreshed = await entry(main.id)
  assert.ok(refreshed)
  assert.equal(refreshed['active_followers'], 2)
  const [mean] = await rows(sql`
    SELECT avg(stars)::float8 AS m FROM ratings WHERE hidden IS NOT TRUE`)
  const meta = (await rows(sql`SELECT value FROM catalogue_meta WHERE key = 'mean'`))[0]
  assert.ok(Math.abs(Number(meta?.['value']) - Number(mean?.['m'])) < 1e-9, 'site-wide mean')
  assert.ok(
    Math.abs(
      Number(refreshed['rating_bayes']) - bayesian({ sum: 8, count: 2, mean: Number(mean?.['m']) }),
    ) < 1e-6,
  )
  const tag = await index.tagInfo(MAIN)
  assert.deepEqual(tag && { decks: tag.decks, followers: tag.followers }, {
    decks: 8,
    followers: 2,
  })
  assert.equal(tag?.label, MAIN)
  assert.deepEqual(await index.tagInfo(`nothing-${u}` as TagSlug), null)
  const top = await index.topTags(1000)
  assert.ok(top.some((t) => t.slug === OTHER && t.decks === 1))
  const languages = await index.languages()
  for (const language of ['de', 'en', 'fr']) assert.ok(languages.includes(language), language)
  assert.deepEqual(languages, [...languages].sort())

  // --- The write paths keep the row as a rebuild would write it -----------------------------
  // After each action the row (or its absence) equals what `rebuildAll` produces for that deck.
  // The time-derived columns (`score`, `rating_bayes`) are left out: the write paths use the real clock, the rebuild the test's.
  await index.rebuildAll(50)
  const live = await seedDeck({ label: 'idx-live', editions: [{ code: 'fr' }], approve: false })
  seeded.push(live.id)
  const REBUILT_ALIKE = (row: Record<string, unknown> | null) => {
    if (!row) return null
    const { score: _s, rating_bayes: _b, ...rest } = row
    return rest
  }
  const agrees = async (label: string) => {
    const written = REBUILT_ALIKE(await entry(live.id))
    await index.rebuildAll(50)
    assert.deepEqual(written, REBUILT_ALIKE(await entry(live.id)), label)
    return written
  }
  assert.equal(await agrees('pending'), null)
  await approveDeck(payload, live.id)
  assert.ok(await agrees('approved'), 'an approved deck has a row')
  const address = editionAddress(payload.config.serverURL, live.owner.handle, 'deck', 'fr')
  const reader = await person('idx-reader')
  const reviewer = await person('idx-reviewer')
  await followEdition(payload, reader.id, address)
  assert.equal((await entry(live.id))?.['followers'], 1, 'follow')
  await agrees('followed')
  await followEdition(payload, reviewer.id, address)
  assert.deepEqual(await ratingsUseCases(payload).save(reviewer.id, live.id, 5, 'ok'), { ok: true })
  assert.equal((await entry(live.id))?.['rating_count'], 1, 'new review')
  await agrees('reviewed')
  const [rated] = (await rows(sql`SELECT id FROM ratings WHERE subject_id = ${live.id}`)).map((r) =>
    Number(r['id']),
  )
  assert.deepEqual(await ratingsUseCases(payload).hide(Number(rated), 'spam'), { ok: true })
  assert.equal((await entry(live.id))?.['rating_count'], 0, 'hidden review')
  await agrees('review hidden')
  // The administration's edit form: showing a review again, through Payload (its hook).
  await payload.update({
    collection: 'ratings',
    id: Number(rated),
    data: { hidden: false },
    overrideAccess: true,
  })
  assert.equal((await entry(live.id))?.['rating_count'], 1, 'review shown again')
  await agrees('review shown')
  assert.deepEqual(await ratingsUseCases(payload).remove(reviewer.id, Number(rated)), { ok: true })
  assert.equal((await entry(live.id))?.['rating_count'], 0, 'deleted review')
  await agrees('review deleted')
  await unfollowEdition(payload, reader.id, address)
  assert.equal((await entry(live.id))?.['followers'], 1, 'unfollow')
  await agrees('unfollowed')
  // Deleting an account deletes its follows: the public count goes down at once, not at the
  // hourly refresh.
  const leaver = await person('idx-leaver')
  await followEdition(payload, leaver.id, address)
  assert.equal((await entry(live.id))?.['followers'], 2, 'a second follower')
  await payload.delete({ collection: 'customers', id: leaver.id, overrideAccess: true })
  assert.equal((await entry(live.id))?.['followers'], 1, 'account deleted')
  await agrees('account deleted')
  await tagsUseCases(payload).setAuthorTags(live.owner.id, 'deck', [OTHER])
  assert.deepEqual((await entry(live.id))?.['tags'], [OTHER], 'tag change')
  await agrees('retagged')
  await hideDeck(payload, live.id, 'spam')
  assert.equal(await agrees('hidden'), null, 'a hidden deck leaves the catalogue')
  await approveDeck(payload, live.id)
  assert.ok(await agrees('unhidden'), 'restored')
  // The administration's form hides as well, in its transaction, and refuses a deck without tags.
  await payload.update({
    collection: 'decks',
    id: live.id,
    data: { status: 'hidden', hiddenReason: 'form' },
    overrideAccess: true,
  })
  assert.equal(await entry(live.id), null, 'hidden through the edit form')
  await db.execute(sql`DELETE FROM deck_tags WHERE deck_id = ${live.id} AND source = 'author'`)
  await assert.rejects(
    payload.update({
      collection: 'decks',
      id: live.id,
      data: { status: 'approved' },
      overrideAccess: true,
    }),
    /tag/i,
  )
  assert.equal(await entry(live.id), null, 'refused, nothing written')

  // A failing upsert never fails the action: the table is out of reach for a moment.
  await db.execute(sql`ALTER TABLE catalogue_entries RENAME TO catalogue_entries_away`)
  try {
    const mainAddress = editionAddress(payload.config.serverURL, main.owner.handle, 'deck', 'fr')
    const followed = await followEdition(payload, reader.id, mainAddress)
    assert.notEqual(followed, 'not_found', 'the follow stands')
  } finally {
    await db.execute(sql`ALTER TABLE catalogue_entries_away RENAME TO catalogue_entries`)
  }

  // --- The total is capped: 'many' above 10,000 ------------------------------------------------
  const crowd = await person('idx-crowd')
  const [author] = await rows(sql`SELECT id FROM authors WHERE customer_id = ${crowd.id}`)
  const MANY = `idx-many-${u}`
  await db.execute(sql`
    INSERT INTO decks (author_id, deck_id, status)
    SELECT ${author?.['id']}, 'many-' || g, 'approved' FROM generate_series(1, 10001) g`)
  await db.execute(sql`
    INSERT INTO catalogue_entries (deck, handle, deck_id, name, name_key, created_at, updated_at,
      search, tags)
    SELECT d.id, 'crowd', d.deck_id, d.deck_id, d.deck_id, now(), now(),
      to_tsvector('simple', d.deck_id), ARRAY[${MANY}]
    FROM decks d WHERE d.author_id = ${author?.['id']}`)
  const crowded = await ask({ tags: [MANY as TagSlug] })
  assert.equal(crowded.total, 'many')
  assert.equal(crowded.rows.length, 20)
  assert.ok(crowded.next)
  assert.equal((await ask({ tags: [MANY as TagSlug], text: 'many' })).total, 'many')
  // A typo with more near matches than the cap: the fallback counts only to the cap
  // (`'over-cap'`, the page says to refine) and ranks the best 1,000 by score. Every near match
  // is as similar to `manny` as the others, so its pages follow (score DESC, deck DESC) exactly,
  // and they neither repeat nor skip a deck.
  await db.execute(sql`UPDATE catalogue_entries SET search_text = deck_id, score = (deck * 7919) % 1000
    WHERE tags @> ARRAY[${MANY}]`)
  const best = (
    await rows(sql`SELECT deck FROM catalogue_entries WHERE tags @> ARRAY[${MANY}]
      ORDER BY score DESC, deck DESC LIMIT 60`)
  ).map((row) => Number(row['deck']))
  const typoPages: number[] = []
  let typoAfter: CatalogueQuery['after'] = null
  for (let n = 0; n < 3; n++) {
    const typo = await ask({ tags: [MANY as TagSlug], text: 'manny', after: typoAfter })
    assert.equal(typo.total, 'over-cap', 'the near matches are counted up to the cap')
    assert.equal(typo.rows.length, 20)
    typoPages.push(...decksOf(typo.rows))
    typoAfter = must(typo.next)
  }
  assert.deepEqual(typoPages, best, 'three pages: the best 60 by score, each deck once')
  // Another sort pages within the same best 1,000.
  const byName = await ask({ tags: [MANY as TagSlug], text: 'manny', sort: 'name' })
  assert.equal(byName.rows.length, 20)
  const bestThousand = new Set<number>(
    (
      await rows(sql`SELECT deck FROM catalogue_entries WHERE tags @> ARRAY[${MANY}]
        ORDER BY score DESC, deck DESC LIMIT 1000`)
    ).map((row) => Number(row['deck'])),
  )
  assert.ok(
    decksOf(byName.rows).every((deck) => bestThousand.has(deck)),
    'within the best 1,000',
  )
  // The fallback's other two ways to the same best 1,000: few enough near matches to sort them
  // all (typoSparseNear above their count), and a walk that meets too few of them along the
  // score order (no near match among the 50 best scores) and sorts them all instead.
  await db.execute(sql`UPDATE catalogue_entries SET search_text = ''
    WHERE tags @> ARRAY[${MANY}] AND score >= 900`)
  const bestNear = (
    await rows(sql`SELECT deck FROM catalogue_entries WHERE tags @> ARRAY[${MANY}]
      AND score < 900 ORDER BY score DESC, deck DESC LIMIT 60`)
  ).map((row) => Number(row['deck']))
  for (const [label, options] of [
    ['all sorted', { typoSparseNear: 20_000 }],
    ['walk then sorted', { typoWalkRows: 50 }],
    ['walked', {}],
  ] as const) {
    const branch = payloadCatalogueIndex(payload, undefined, { clock: () => NOW, ...options })
    const seen: number[] = []
    let next: CatalogueQuery['after'] = null
    for (let n = 0; n < 3; n++) {
      const typo = await branch.query({
        text: 'manny',
        tags: [MANY as TagSlug],
        languages: [],
        license: null,
        size: null,
        sort: 'relevant',
        after: next,
        before: null,
        limit: 20,
      })
      assert.equal(typo.total, 'over-cap', label)
      seen.push(...decksOf(typo.rows))
      next = must(typo.next)
    }
    assert.deepEqual(seen, bestNear, `${label}: the best 60 near matches by score, each once`)
  }

  // A deep page inside a large tie group (10,001 rows with followers = 0): the keyset is an
  // index condition on the whole (followers, deck) key, never a filter over the tie group.
  await db.execute(sql`ANALYZE catalogue_entries`)
  const deep = await rows(sql`
    SELECT deck, followers FROM catalogue_entries c WHERE c.tags @> ARRAY[${MANY}]
    ORDER BY ${must(keysetSql('followers', { deck: 1, value: 0 }, true)).order}
    OFFSET 5000 LIMIT 1`)
  const deepKey = { deck: Number(deep[0]?.['deck']), value: Number(deep[0]?.['followers']) }
  for (const forward of [true, false]) {
    const keyset = must(keysetSql('followers', deepKey, forward))
    const [explained] = await rows(sql`EXPLAIN (FORMAT JSON) SELECT c.deck FROM catalogue_entries c
      WHERE ${keyset.where} ORDER BY ${keyset.order} LIMIT 21`)
    const plan = JSON.stringify(explained?.['QUERY PLAN'])
    const nodes: Record<string, unknown>[] = []
    const walk = (node: unknown) => {
      if (typeof node !== 'object' || node === null) return
      if (Array.isArray(node)) {
        node.forEach(walk)
        return
      }
      const record = node as Record<string, unknown>
      if ('Node Type' in record) nodes.push(record)
      Object.values(record).forEach(walk)
    }
    walk(explained?.['QUERY PLAN'])
    const scan = nodes.find((node) => node['Index Name'] === 'catalogue_entries_followers_idx')
    assert.ok(scan, `followers index used: ${plan}`)
    assert.match(
      String(scan['Index Cond']),
      /deck/,
      `row comparison in the index condition: ${plan}`,
    )
    assert.equal(scan['Filter'], undefined, `no filter over the tie group: ${plan}`)
  }
  await db.execute(sql`DELETE FROM decks WHERE author_id = ${author?.['id']}`)
  console.log('decks.catalogue-index.integration: ok')
} finally {
  await payload.destroy()
}
process.exit(0)
