import { sql } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'
import type { CatalogueStore, PublicEdition } from '../../application/catalogue'
import { isDeckStatus } from '../../domain/status'
import { storedProvenance } from './provenance-fields'

const get = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const nullableText = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
/** A number as node-postgres gives it (`avg` and `count(*)` arrive as text), 0 when it is not one. */
const num = (value: unknown): number => {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}
/** A whole number: a count or an id. */
const count = (value: unknown): number => Math.trunc(num(value))
/** A timestamp as node-postgres or a JSON aggregate gives it (Date or ISO text). */
const date = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'string' ? value : 0)

/**
 * Reads of the public catalogue and deck pages, on Postgres through Payload's drizzle (search and
 * aggregates) and Local API (as the system: these pages are public, and only approved decks, or a
 * pending deck shown to its author by the use case, leave this adapter's callers).
 */
export function payloadCatalogueStore(payload: Payload): CatalogueStore {
  const system = { overrideAccess: true, depth: 0 } as const
  const db = () => payload.db.drizzle

  return {
    async deck(handle, deckId) {
      const author = (
        await payload.find({
          collection: 'authors',
          where: { handle: { equals: handle } },
          limit: 1,
          pagination: false,
          select: { handle: true, customer: true },
          ...system,
        })
      ).docs[0]
      if (!author) return null
      const deck = (
        await payload.find({
          collection: 'decks',
          where: { and: [{ author: { equals: author.id } }, { deckId: { equals: deckId } }] },
          limit: 1,
          pagination: false,
          select: { status: true },
          ...system,
        })
      ).docs[0]
      if (!deck) return null
      const status = get(deck, 'status')
      if (!isDeckStatus(status)) throw new Error(`Unknown deck status: ${String(status)}`)
      const customer = get(author, 'customer')
      const customerId = typeof customer === 'object' ? get(customer, 'id') : customer
      return { id: deck.id, status, customerId: typeof customerId === 'number' ? customerId : null }
    },

    async editions(deck) {
      // Every version of the deck's editions, newest first; an edition's latest is its pointer.
      const result = await db().execute<{
        code: unknown
        latest: unknown
        id: unknown
        version: unknown
        received_at: unknown
        summary: unknown
        previews: unknown
        source: unknown
      }>(sql`
        SELECT e.code, e.latest_version_id AS latest, v.id, v.version, v.received_at,
          v.summary - 'search' AS summary,
          CASE WHEN v.source_sha IS NOT NULL THEN jsonb_build_object(
            'repositoryId', v.source_repository_id, 'repository', v.source_repository,
            'private', v.source_private, 'sha', v.source_sha, 'ref', v.source_ref,
            'workflowRef', v.source_workflow_ref, 'runUrl', v.source_run_url) END AS source,
          CASE WHEN jsonb_typeof(v.preview->'notes') = 'array'
            THEN jsonb_array_length(v.preview->'notes') ELSE 0 END AS previews
        FROM editions e
        JOIN versions v ON v.edition_id = e.id
        WHERE e.deck_id = ${deck} AND e.latest_version_id IS NOT NULL
        ORDER BY e.code, v.received_at DESC, v.id DESC
      `)
      const editions = new Map<string, PublicEdition>()
      const history = new Map<string, PublicEdition['versions']>()
      for (const row of result.rows) {
        const code = text(row.code)
        const summary = row.summary
        const entry = {
          version: text(row.version),
          receivedAt: date(row.received_at),
          notes: count(get(summary, 'notes')),
          source: storedProvenance(row.source),
        }
        history.set(code, [...(history.get(code) ?? []), entry])
        if (count(row.id) !== count(row.latest)) continue
        editions.set(code, {
          code,
          name: text(get(summary, 'name')),
          description: nullableText(get(summary, 'description')),
          icon: nullableText(get(summary, 'icon')),
          languages: strings(get(summary, 'languages')),
          license: nullableText(get(summary, 'license')),
          homepage: nullableText(get(summary, 'homepage')),
          notes: entry.notes,
          version: entry.version,
          receivedAt: entry.receivedAt,
          source: entry.source,
          versions: [],
          previews: count(row.previews),
        })
      }
      return [...editions.values()].map((edition) => ({
        ...edition,
        versions: history.get(edition.code) ?? [],
      }))
    },

    async followers(deck) {
      // The catalogue's definition (adapters/payload/catalogue-index.ts): the author's own
      // follows do not count, so the deck page and its catalogue card agree.
      const result = await db().execute<{ followers: unknown }>(sql`
        SELECT count(DISTINCT f.customer_id) AS followers
        FROM follows f
        JOIN editions e ON e.id = f.edition_id
        JOIN decks d ON d.id = e.deck_id
        JOIN authors a ON a.id = d.author_id
        WHERE e.deck_id = ${deck} AND f.customer_id IS DISTINCT FROM a.customer_id
      `)
      return count(result.rows[0]?.followers)
    },

    async preview(deck, code) {
      const result = await db().execute<{ preview: unknown }>(sql`
        SELECT v.preview FROM editions e JOIN versions v ON v.id = e.latest_version_id
        WHERE e.deck_id = ${deck} AND e.code = ${code}
        LIMIT 1
      `)
      return result.rows[0]?.preview ?? null
    },
  }
}
