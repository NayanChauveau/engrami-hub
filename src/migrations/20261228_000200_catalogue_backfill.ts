import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * The author tags of the decks published before tags existed (migration 20261228_000200), keyed by
 * the deck's identifier as its author published it (`/d/<handle>/<deck-id>`). Proposed by Claude,
 * reviewed by the owner.
 */
export const BACKFILL_TAGS: Readonly<Record<string, readonly string[]>> = {
  'french-geography': ['geography', 'france', 'maps'],
  'art-history': ['art-history', 'painting', 'art'],
  nature: ['nature', 'biology', 'plants', 'animals'],
  'wset3-wine': ['wine', 'wset', 'certification'],
  'diving-theory': ['diving', 'scuba', 'ffessm', 'french'],
}

/** The owner's public handle (engrami.app/d/nayan/<deck-id>): never given to anyone else. */
export const OWNER_HANDLE = 'nayan'

const UPPERCASE_WORDS = new Set(['wset', 'ffessm'])

/** `art-history` -> `Art history`; the names of bodies stay in capitals (`WSET`, `FFESSM`). */
export function tagLabel(slug: string): string {
  const words = slug
    .split('-')
    .map((word) => (UPPERCASE_WORDS.has(word) ? word.toUpperCase() : word))
  const text = words.join(' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export interface BackfillDeck {
  id: number
  deckId: string
  hasAuthorTags: boolean
}
export interface BackfillStep {
  deck: number
  tags: { slug: string; label: string }[]
}

/**
 * What to add to the decks the database holds: only the listed decks that exist, and only those
 * with no author tag yet (so a second run, or a deck whose author already chose, changes nothing).
 */
export function planBackfill(decks: readonly BackfillDeck[]): BackfillStep[] {
  const steps: BackfillStep[] = []
  for (const deck of decks) {
    const slugs = BACKFILL_TAGS[deck.deckId]
    if (!slugs || deck.hasAuthorTags) continue
    steps.push({ deck: deck.id, tags: slugs.map((slug) => ({ slug, label: tagLabel(slug) })) })
  }
  return steps
}

// Data only: author tags for the decks published before tags existed (the five of the owner), then
// a rebuild of the catalogue read model so the tags show. A deck the database does not hold is
// skipped; a deck that already has author tags is left alone; running it again adds nothing.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  const found = await db.execute(sql`
  SELECT d."id" AS "id", d."deck_id" AS "deckId",
    EXISTS (SELECT 1 FROM "deck_tags" t WHERE t."deck_id" = d."id" AND t."source" = 'author') AS "hasAuthorTags"
  FROM "decks" d JOIN "authors" a ON a."id" = d."author_id"
  WHERE d."status" = 'approved' AND a."handle" = ${OWNER_HANDLE}`)
  const decks = found.rows.map((row) => ({
    id: Number(row['id']),
    deckId: String(row['deckId']),
    hasAuthorTags: row['hasAuthorTags'] === true,
  }))
  for (const step of planBackfill(decks)) {
    for (const tag of step.tags) {
      await db.execute(sql`
      INSERT INTO "tags" ("slug", "label") VALUES (${tag.slug}, ${tag.label}) ON CONFLICT ("slug") DO NOTHING`)
      // A word since merged goes to the tag that replaced it; a banned word is not put back.
      await db.execute(sql`
      INSERT INTO "deck_tags" ("deck_id", "tag_id", "source")
      SELECT ${step.deck}, COALESCE(t."merged_into_id", t."id"), 'author'
      FROM "tags" t
      WHERE t."slug" = ${tag.slug} AND t."banned_at" IS NULL
        AND NOT EXISTS (SELECT 1 FROM "tags" m WHERE m."id" = t."merged_into_id" AND m."banned_at" IS NOT NULL)
      ON CONFLICT ("deck_id", "tag_id") DO NOTHING`)
    }
  }
  // The catalogue is rebuilt by the module's job (queue `decks`), once: not queued again while a
  // rebuild is waiting.
  await db.execute(sql`
  INSERT INTO "payload_jobs" ("task_slug", "queue", "input", "total_tried", "has_error", "processing")
  SELECT 'decks-catalogue-rebuild', 'decks', '{}'::jsonb, 0, false, false
  WHERE NOT EXISTS (
    SELECT 1 FROM "payload_jobs"
    WHERE "task_slug" = 'decks-catalogue-rebuild' AND "completed_at" IS NULL AND "has_error" IS NOT TRUE
  )`)
}

// The tags stay: authors and the community use them by now, and the data is not worth losing.
export async function down(_args: MigrateDownArgs): Promise<void> {
  await Promise.resolve()
}
