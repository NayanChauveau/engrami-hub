import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import type { ShownTag, Tag, TaggedDeck, TagRow, TagsStore } from '../../application/ports'
import { DecksError } from '../../domain/errors'
import { isDeckStatus } from '../../domain/status'
import type { TagSlug } from '../../domain/tags'
import { transactionDb } from './transaction-db'

const id = (value: unknown): number => Number(value)
const nullableId = (value: unknown): number | null => (value === null ? null : Number(value))
const date = (value: unknown): Date | null =>
  value === null || value === undefined
    ? null
    : value instanceof Date
      ? value
      : new Date(typeof value === 'string' ? value : 0)

const tagOf = (row: Record<string, unknown>): Tag => ({
  id: id(row['id']),
  slug: String(row['slug']) as TagSlug,
  label: String(row['label']),
  bannedAt: date(row['banned_at']),
})

/** Namespace of the per-deck advisory lock that serializes writes to a deck's shown tags. */
const DECK_LOCK = 7311

/** A `merged_into` chain is flat (a merge repoints the old ones), so this is only a safeguard. */
const MAX_HOPS = 8

/**
 * Tags on Postgres through Payload's drizzle. Rows are unique per `(deck, tag)`, so every insert is
 * `ON CONFLICT DO NOTHING`; the cap of shown tags and the author's replacement run in one
 * transaction holding the deck's advisory lock, so two simultaneous requests cannot both take the
 * last place. With `req`, joins that request's transaction.
 */
export function payloadTagsStore(payload: Payload, req?: Partial<PayloadRequest>): TagsStore {
  const database = () => transactionDb(payload, req)
  type Db = Awaited<ReturnType<typeof database>>
  const inTransaction = async <T>(work: (db: Db) => Promise<T>): Promise<T> =>
    (await database()).transaction((tx) => work(tx as unknown as Db))
  const lockDeck = (db: Db, deck: number) =>
    db.execute(sql`SELECT pg_advisory_xact_lock(${DECK_LOCK}, ${deck})`)

  const resolve = async (db: Db, slug: string): Promise<Tag | null> => {
    let result = await db.execute(
      sql`SELECT id, slug, label, banned_at, merged_into_id FROM tags WHERE slug = ${slug}`,
    )
    // The word typed was banned itself (a merged alias banned as a slur): it stays banned.
    let banned: Date | null = null
    for (let hop = 0; hop < MAX_HOPS; hop++) {
      const row = result.rows[0]
      if (!row) return null
      banned ??= date(row['banned_at'])
      const next = nullableId(row['merged_into_id'])
      if (next === null) return { ...tagOf(row), bannedAt: banned }
      result = await db.execute(
        sql`SELECT id, slug, label, banned_at, merged_into_id FROM tags WHERE id = ${next}`,
      )
    }
    return null
  }

  /** The tag a merged one ends at (itself when not merged), or null past MAX_HOPS. */
  const finalTarget = async (db: Db, tag: number): Promise<Record<string, unknown> | null> => {
    let current = tag
    for (let hop = 0; hop < MAX_HOPS; hop++) {
      const row = (
        await db.execute(sql`SELECT id, merged_into_id, banned_at FROM tags WHERE id = ${current}`)
      ).rows[0]
      if (!row) return null
      const next = nullableId(row['merged_into_id'])
      if (next === null) return row
      current = next
    }
    return null
  }

  return {
    async deckByPath(handle, deckId): Promise<TaggedDeck | null> {
      const row = (
        await (
          await database()
        ).execute(
          sql`SELECT d.id, d.status, a.customer_id FROM decks d JOIN authors a ON a.id = d.author_id WHERE a.handle = ${handle} AND d.deck_id = ${deckId}`,
        )
      ).rows[0]
      if (!row) return null
      const status = row['status']
      return {
        id: id(row['id']),
        // An unknown status is never shown: treated as hidden.
        status: isDeckStatus(status) ? status : 'hidden',
        ownerId: nullableId(row['customer_id']),
      }
    },
    async isFollower(customerId, deck) {
      const result = await (
        await database()
      ).execute(
        sql`SELECT 1 FROM follows f JOIN editions e ON e.id = f.edition_id WHERE f.customer_id = ${customerId} AND e.deck_id = ${deck} LIMIT 1`,
      )
      return result.rows.length > 0
    },
    async resolve(slug) {
      return resolve(await database(), slug)
    },
    async own(slug): Promise<TagRow | null> {
      const row = (
        await (
          await database()
        ).execute(
          sql`SELECT id, slug, label, banned_at, merged_into_id FROM tags WHERE slug = ${slug}`,
        )
      ).rows[0]
      return row ? { ...tagOf(row), mergedInto: nullableId(row['merged_into_id']) } : null
    },
    async ensure(slug, label) {
      const db = await database()
      await db.execute(
        sql`INSERT INTO tags (slug, label) VALUES (${slug}, ${label}) ON CONFLICT (slug) DO NOTHING`,
      )
      const tag = await resolve(db, slug)
      if (!tag) throw new Error(`tag ${slug} vanished`)
      return tag
    },
    async shownTags(deck): Promise<ShownTag[]> {
      const result = await (
        await database()
      ).execute(
        // A merged tag's rows show as its target (once, the author's source first) and a banned
        // tag's rows not at all, while the background rewrite has not reached the deck yet.
        sql`SELECT * FROM (
          SELECT DISTINCT ON (t.id) t.id, t.slug, t.label, t.banned_at, dt.source
          FROM deck_tags dt JOIN tags own ON own.id = dt.tag_id
          JOIN tags t ON t.id = coalesce(own.merged_into_id, own.id)
          WHERE dt.deck_id = ${deck} AND t.banned_at IS NULL AND t.merged_into_id IS NULL
          ORDER BY t.id, (dt.source = 'author') DESC) shown
          ORDER BY (source = 'author') DESC, label, id`,
      )
      return result.rows.map((row) => ({
        tag: tagOf(row),
        source: row['source'] === 'author' ? 'author' : 'community',
      }))
    },
    async setAuthorTags(deck, tags, max) {
      const ids = tags.map((tag) => tag.id)
      const list = sql.join(
        ids.map((one) => sql`${one}`),
        sql`, `,
      )
      return inTransaction(async (db) => {
        await lockDeck(db, deck)
        // Under the deck's lock, like `addCommunityTag`: the community tags that stay count too.
        const community = await db.execute(
          sql`SELECT count(*)::int AS n FROM deck_tags WHERE deck_id = ${deck} AND source = 'community' AND tag_id NOT IN (${list})`,
        )
        if (Number(community.rows[0]?.['n'] ?? 0) + ids.length > max) return false
        await db.execute(
          sql`DELETE FROM deck_tags WHERE deck_id = ${deck} AND source = 'author' AND tag_id NOT IN (${list})`,
        )
        for (const tag of ids) {
          await db.execute(
            sql`INSERT INTO deck_tags (deck_id, tag_id, source) VALUES (${deck}, ${tag}, 'author') ON CONFLICT (deck_id, tag_id) DO UPDATE SET source = 'author', updated_at = now()`,
          )
        }
        await db.execute(
          sql`DELETE FROM deck_tag_blocks WHERE deck_id = ${deck} AND tag_id IN (${list})`,
        )
        await db.execute(
          sql`DELETE FROM tag_proposals WHERE deck_id = ${deck} AND tag_id IN (${list})`,
        )
        return true
      })
    },
    async waitingProposals(deck, min) {
      const result = await (
        await database()
      ).execute(
        sql`SELECT t.id, t.slug, t.label, t.banned_at FROM tag_proposals p JOIN tags t ON t.id = p.tag_id WHERE p.deck_id = ${deck} GROUP BY t.id HAVING count(*) >= ${min} ORDER BY min(p.created_at), t.id`,
      )
      return result.rows.map(tagOf)
    },
    async addCommunityTag(deck, tag, max) {
      return inTransaction(async (db) => {
        await lockDeck(db, deck)
        const held = await db.execute(
          sql`SELECT 1 FROM deck_tags WHERE deck_id = ${deck} AND tag_id = ${tag}`,
        )
        if (held.rows.length === 0) {
          const count = await db.execute(
            sql`SELECT count(*)::int AS n FROM deck_tags WHERE deck_id = ${deck}`,
          )
          if (Number(count.rows[0]?.['n']) >= max) return false
          await db.execute(
            sql`INSERT INTO deck_tags (deck_id, tag_id, source) VALUES (${deck}, ${tag}, 'community') ON CONFLICT (deck_id, tag_id) DO NOTHING`,
          )
        }
        await db.execute(sql`DELETE FROM tag_proposals WHERE deck_id = ${deck} AND tag_id = ${tag}`)
        return true
      })
    },
    async removeShown(deck, tag) {
      const result = await (
        await database()
      ).execute(
        sql`DELETE FROM deck_tags WHERE deck_id = ${deck} AND tag_id IN (SELECT id FROM tags WHERE id = ${tag} OR merged_into_id = ${tag}) RETURNING id`,
      )
      return result.rows.length > 0
    },
    async block(deck, tag) {
      await inTransaction(async (db) => {
        await lockDeck(db, deck)
        await db.execute(
          sql`INSERT INTO deck_tag_blocks (deck_id, tag_id) VALUES (${deck}, ${tag}) ON CONFLICT (deck_id, tag_id) DO NOTHING`,
        )
        await db.execute(sql`DELETE FROM tag_proposals WHERE deck_id = ${deck} AND tag_id = ${tag}`)
      })
    },
    async isBlocked(deck, tag) {
      const result = await (
        await database()
      ).execute(sql`SELECT 1 FROM deck_tag_blocks WHERE deck_id = ${deck} AND tag_id = ${tag}`)
      return result.rows.length > 0
    },
    async propose(deck, tag, customerId) {
      return inTransaction(async (db) => {
        // Under the deck's lock, like `addCommunityTag` and `block`: once they have dropped the
        // tag's proposals, no proposal comes back behind them.
        await lockDeck(db, deck)
        const shown = await db.execute(
          sql`SELECT 1 FROM deck_tags WHERE deck_id = ${deck} AND tag_id = ${tag}`,
        )
        if (shown.rows.length > 0) return 'shown' as const
        const blocked = await db.execute(
          sql`SELECT 1 FROM deck_tag_blocks WHERE deck_id = ${deck} AND tag_id = ${tag}`,
        )
        if (blocked.rows.length > 0) return 'blocked' as const
        await db.execute(
          sql`INSERT INTO tag_proposals (deck_id, tag_id, customer_id) VALUES (${deck}, ${tag}, ${customerId}) ON CONFLICT (deck_id, tag_id, customer_id) DO NOTHING`,
        )
        return 'proposed' as const
      })
    },
    async withdraw(deck, tag, customerId) {
      await (
        await database()
      ).execute(
        sql`DELETE FROM tag_proposals WHERE deck_id = ${deck} AND tag_id = ${tag} AND customer_id = ${customerId}`,
      )
    },
    async proposers(deck, tag) {
      const result = await (
        await database()
      ).execute(
        sql`SELECT count(*)::int AS n FROM tag_proposals WHERE deck_id = ${deck} AND tag_id = ${tag}`,
      )
      return Number(result.rows[0]?.['n'] ?? 0)
    },
    async proposedBy(deck, customerId) {
      const result = await (
        await database()
      ).execute(
        sql`SELECT tag_id FROM tag_proposals WHERE deck_id = ${deck} AND customer_id = ${customerId}`,
      )
      return result.rows.map((row) => id(row['tag_id']))
    },
    async clearProposals(deck, tag) {
      await (
        await database()
      ).execute(sql`DELETE FROM tag_proposals WHERE deck_id = ${deck} AND tag_id = ${tag}`)
    },
    async proposalsOf(deck) {
      const result = await (
        await database()
      ).execute(
        sql`SELECT t.id, t.slug, t.label, t.banned_at, count(*)::int AS n FROM tag_proposals p JOIN tags t ON t.id = p.tag_id WHERE p.deck_id = ${deck} GROUP BY t.id ORDER BY n DESC, t.slug`,
      )
      return result.rows.map((row) => ({ tag: tagOf(row), proposers: Number(row['n']) }))
    },
    async recordMerge(from, into) {
      await inTransaction(async (db) => {
        // Both rows locked, lowest id first: two merges cannot deadlock, and a tag merged or
        // banned meanwhile is seen as it is now.
        const locked = await db.execute(
          sql`SELECT id, merged_into_id, banned_at FROM tags WHERE id IN (${from}, ${into}) ORDER BY id FOR UPDATE`,
        )
        const stale = locked.rows.some(
          (row) =>
            row['merged_into_id'] !== null || (id(row['id']) === into && row['banned_at'] !== null),
        )
        if (locked.rows.length !== 2 || stale) throw new DecksError('invalid_tags')
        await db.execute(
          sql`UPDATE tags SET merged_into_id = ${into}, updated_at = now() WHERE id = ${from} OR merged_into_id = ${from}`,
        )
      })
    },
    async recordBan(tag) {
      await (
        await database()
      ).execute(
        sql`UPDATE tags SET banned_at = coalesce(banned_at, now()), updated_at = now() WHERE id = ${tag}`,
      )
    },
    async rewriteBatch(tag, limit) {
      return inTransaction(async (db) => {
        const row = (
          await db.execute(sql`SELECT merged_into_id, banned_at FROM tags WHERE id = ${tag}`)
        ).rows[0]
        if (!row) return []
        const merged = nullableId(row['merged_into_id']) !== null
        if (!merged && row['banned_at'] === null) return []
        // Merged into a tag banned since: its rows go, as the target's did.
        const target = merged ? await finalTarget(db, tag) : null
        const moving = target !== null && target['banned_at'] === null
        const into = target === null ? null : id(target['id'])
        const picked = await db.execute(
          merged
            ? sql`SELECT deck_id FROM (SELECT deck_id FROM deck_tags WHERE tag_id = ${tag} UNION SELECT deck_id FROM tag_proposals WHERE tag_id = ${tag} UNION SELECT deck_id FROM deck_tag_blocks WHERE tag_id = ${tag}) d ORDER BY deck_id LIMIT ${limit}`
            : sql`SELECT deck_id FROM (SELECT deck_id FROM deck_tags WHERE tag_id = ${tag} UNION SELECT deck_id FROM tag_proposals WHERE tag_id = ${tag}) d ORDER BY deck_id LIMIT ${limit}`,
        )
        const decks = picked.rows.map((one) => id(one['deck_id']))
        if (decks.length === 0) return []
        const batch = sql`${`{${decks.join(',')}}`}::int[]`
        // Each deck's lock, in deck order, like `propose`, `addCommunityTag` and `block`: the rule
        // below (no proposal for a tag the deck shows or blocks) holds against them too.
        for (const deck of decks) await lockDeck(db, deck)
        if (moving && into !== null) {
          await db.execute(
            sql`INSERT INTO deck_tags (deck_id, tag_id, source) SELECT deck_id, ${into}, source FROM deck_tags WHERE tag_id = ${tag} AND deck_id = ANY(${batch}) ON CONFLICT (deck_id, tag_id) DO UPDATE SET source = 'author', updated_at = now() WHERE EXCLUDED.source = 'author'`,
          )
          await db.execute(
            sql`INSERT INTO tag_proposals (deck_id, tag_id, customer_id) SELECT deck_id, ${into}, customer_id FROM tag_proposals WHERE tag_id = ${tag} AND deck_id = ANY(${batch}) ON CONFLICT (deck_id, tag_id, customer_id) DO NOTHING`,
          )
          await db.execute(
            sql`INSERT INTO deck_tag_blocks (deck_id, tag_id) SELECT deck_id, ${into} FROM deck_tag_blocks WHERE tag_id = ${tag} AND deck_id = ANY(${batch}) ON CONFLICT (deck_id, tag_id) DO NOTHING`,
          )
          // A deck that now shows or blocks the target keeps no proposal for it, as `propose`
          // refuses one: the source's proposals are dropped there instead of moved.
          await db.execute(
            sql`DELETE FROM tag_proposals p WHERE p.tag_id = ${into} AND p.deck_id = ANY(${batch}) AND (EXISTS (SELECT 1 FROM deck_tags s WHERE s.deck_id = p.deck_id AND s.tag_id = p.tag_id) OR EXISTS (SELECT 1 FROM deck_tag_blocks b WHERE b.deck_id = p.deck_id AND b.tag_id = p.tag_id))`,
          )
        }
        await db.execute(
          sql`DELETE FROM deck_tags WHERE tag_id = ${tag} AND deck_id = ANY(${batch})`,
        )
        await db.execute(
          sql`DELETE FROM tag_proposals WHERE tag_id = ${tag} AND deck_id = ANY(${batch})`,
        )
        if (merged)
          await db.execute(
            sql`DELETE FROM deck_tag_blocks WHERE tag_id = ${tag} AND deck_id = ANY(${batch})`,
          )
        return decks
      })
    },
    async autocomplete(prefix, limit) {
      const result = await (
        await database()
      ).execute(
        // Only words a catalogue deck shows: a proposal alone (or a pending deck) suggests nothing.
        sql`SELECT t.id, t.slug, t.label, t.banned_at FROM tags t JOIN tag_counts c ON c.tag = t.slug WHERE t.slug LIKE ${`${prefix}%`} AND c.decks >= 1 AND t.merged_into_id IS NULL AND t.banned_at IS NULL ORDER BY t.slug LIMIT ${limit}`,
      )
      return result.rows.map(tagOf)
    },
  }
}
