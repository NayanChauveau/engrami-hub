import assert from 'node:assert/strict'
import { sql } from '@payloadcms/db-postgres'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import {
  BACKFILL_TAGS,
  OWNER_HANDLE,
  up,
} from '../src/migrations/20261228_000200_catalogue_backfill'

// The tags backfill on the real database, seeded: the owner's published decks get their tags (author
// source), a deck absent from the database is skipped, another author's deck with the same deck_id is
// left alone, a deck already tagged by its author is left alone, a second run changes nothing, and
// the catalogue rebuild is queued once.
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const payload = await getPayload({ config })
const db = payload.db.drizzle
const rows = async (query: ReturnType<typeof sql>) =>
  ((await db.execute(query)) as { rows: Record<string, unknown>[] }).rows
const run = () => up({ db, payload, req: {} as never, session: undefined } as never)
const allSlugs = [
  ...new Set(Object.values(BACKFILL_TAGS).flat()),
  'chosen-by-author',
  'flora',
  'fauna-banned',
]
const handles = [OWNER_HANDLE, 'backfill-other']
const slugList = sql.join(
  allSlugs.map((slug) => sql`${slug}`),
  sql`, `,
)
const handleList = sql.join(
  handles.map((handle) => sql`${handle}`),
  sql`, `,
)

const cleanup = async () => {
  await db.execute(
    sql`DELETE FROM "decks" WHERE "author_id" IN (SELECT "id" FROM "authors" WHERE "handle" IN (${handleList}))`,
  )
  await db.execute(sql`DELETE FROM "authors" WHERE "handle" IN (${handleList})`)
  await db.execute(sql`DELETE FROM "tags" WHERE "slug" IN (${slugList})`)
  // The rebuild queued by the runs is this test's own: nothing waits for it.
  await db.execute(sql`DELETE FROM "payload_jobs" WHERE "task_slug" = 'decks-catalogue-rebuild'`)
}
const tagsOf = async (author: string, deckId: string) =>
  (
    await rows(sql`
    SELECT t."slug" AS "slug", dt."source" AS "source" FROM "deck_tags" dt
    JOIN "tags" t ON t."id" = dt."tag_id"
    JOIN "decks" d ON d."id" = dt."deck_id"
    JOIN "authors" a ON a."id" = d."author_id"
    WHERE a."handle" = ${author} AND d."deck_id" = ${deckId} ORDER BY t."slug"`)
  ).map((row) => `${String(row['slug'])}:${String(row['source'])}`)
const snapshot = async () =>
  JSON.stringify([
    await rows(
      sql`SELECT "slug", "label" FROM "tags" WHERE "slug" IN (${slugList}) ORDER BY "slug"`,
    ),
    await rows(
      sql`SELECT "deck_id", "tag_id", "source" FROM "deck_tags" ORDER BY "deck_id", "tag_id"`,
    ),
  ])
const pendingJobs = async () =>
  Number(
    (
      await rows(sql`SELECT count(*) AS "n" FROM "payload_jobs"
        WHERE "task_slug" = 'decks-catalogue-rebuild' AND "completed_at" IS NULL`)
    )[0]?.['n'],
  )
const expected = (deckId: string) =>
  [...(BACKFILL_TAGS[deckId] ?? [])].sort().map((slug) => `${slug}:author`)

try {
  await cleanup()
  const seeded = async (handle: string) =>
    Number(
      (await rows(sql`INSERT INTO "authors" ("handle") VALUES (${handle}) RETURNING "id"`))[0]?.[
        'id'
      ],
    )
  const owner = await seeded(OWNER_HANDLE)
  const other = await seeded('backfill-other')
  const deck = async (author: number, deckId: string, status: string) =>
    Number(
      (
        await rows(sql`INSERT INTO "decks" ("author_id", "deck_id", "status")
          VALUES (${author}, ${deckId}, ${status}::"enum_decks_status") RETURNING "id"`)
      )[0]?.['id'],
    )
  // Present: four of the owner's five (diving-theory is absent), one of them already tagged by its
  // author; the owner's pending deck is not published; another author's `nature`.
  await deck(owner, 'nature', 'approved')
  await deck(owner, 'wset3-wine', 'approved')
  await deck(owner, 'art-history', 'approved')
  const chosen = await deck(owner, 'french-geography', 'approved')
  await deck(other, 'nature', 'approved')
  await db.execute(
    sql`INSERT INTO "tags" ("slug", "label") VALUES ('chosen-by-author', 'Chosen by author')`,
  )
  await db.execute(sql`INSERT INTO "deck_tags" ("deck_id", "tag_id", "source")
    SELECT ${chosen}, "id", 'author' FROM "tags" WHERE "slug" = 'chosen-by-author'`)
  // The production-only states, on the owner's `nature` (nature, biology, plants, animals):
  // `biology` is banned, `plants` was merged into `flora`, `animals` into a banned tag.
  await db.execute(sql`INSERT INTO "tags" ("slug", "label", "banned_at")
    VALUES ('biology', 'Biology', now()), ('fauna-banned', 'Fauna banned', now())`)
  await db.execute(sql`INSERT INTO "tags" ("slug", "label") VALUES ('flora', 'Flora')`)
  await db.execute(sql`INSERT INTO "tags" ("slug", "label", "merged_into_id")
    SELECT 'plants', 'Plants', "id" FROM "tags" WHERE "slug" = 'flora'`)
  await db.execute(sql`INSERT INTO "tags" ("slug", "label", "merged_into_id")
    SELECT 'animals', 'Animals', "id" FROM "tags" WHERE "slug" = 'fauna-banned'`)
  await db.execute(sql`DELETE FROM "payload_jobs" WHERE "task_slug" = 'decks-catalogue-rebuild'`)

  await run()
  for (const deckId of ['wset3-wine', 'art-history'])
    assert.deepEqual(await tagsOf(OWNER_HANDLE, deckId), expected(deckId), deckId)
  // banned `biology` skipped, `plants` attached as its target `flora`, `animals` (merged into a
  // banned tag) skipped; the word itself is never attached when merged.
  assert.deepEqual(await tagsOf(OWNER_HANDLE, 'nature'), ['flora:author', 'nature:author'])
  assert.deepEqual(await tagsOf(OWNER_HANDLE, 'french-geography'), ['chosen-by-author:author'])
  assert.deepEqual(await tagsOf('backfill-other', 'nature'), [], "another author's deck")
  assert.deepEqual(
    await rows(
      sql`SELECT "label" FROM "tags" WHERE "slug" IN ('wset', 'art-history', 'maps') ORDER BY "slug"`,
    ),
    [{ label: 'Art history' }, { label: 'WSET' }],
    'labels; the skipped deck made no `maps` tag',
  )
  assert.equal(await pendingJobs(), 1, 'the rebuild is queued once')
  const queued = (
    await rows(
      sql`SELECT "queue" FROM "payload_jobs" WHERE "task_slug" = 'decks-catalogue-rebuild'`,
    )
  )[0]
  assert.equal(queued?.['queue'], 'decks')

  const after = await snapshot()
  await run()
  assert.equal(await snapshot(), after, 'a second run changes nothing')
  assert.equal(await pendingJobs(), 1, 'still queued once')
  console.log('decks.backfill.integration: ok')
} finally {
  await cleanup()
  await payload.destroy()
}
process.exit(0)
