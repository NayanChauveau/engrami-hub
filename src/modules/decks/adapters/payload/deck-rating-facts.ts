import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import type { DeckRatingFacts } from '../../application/deck-ratings'
import { isDeckStatus } from '../../domain/status'

const id = (value: unknown): number | null => {
  const number = Number(value)
  return value !== null && Number.isSafeInteger(number) ? number : null
}

/**
 * The facts a deck gives the ratings, read on Postgres through Payload's drizzle: its status and
 * owner, whether a person follows one of its editions, a person's public name, and the public
 * path of decks. With `req`, reads in that request's transaction.
 */
export function payloadDeckRatingFacts(
  payload: Payload,
  req?: Partial<PayloadRequest>,
): DeckRatingFacts & {
  paths(deckIds: readonly number[]): Promise<Map<number, { handle: string; deckId: string }>>
} {
  const database = async () => {
    const transaction = req?.transactionID === undefined ? undefined : await req.transactionID
    const session: unknown =
      transaction === undefined ? undefined : Reflect.get(Object(payload.db.sessions), transaction)
    return (
      (Reflect.get(Object(session), 'db') as typeof payload.db.drizzle | undefined) ??
      payload.db.drizzle
    )
  }
  return {
    async deck(deckId) {
      const row = (
        await (
          await database()
        ).execute(
          sql`SELECT d.status, a.customer_id FROM decks d JOIN authors a ON a.id = d.author_id WHERE d.id = ${deckId}`,
        )
      ).rows[0]
      if (!row) return null
      const status = row['status']
      // An unknown status is never shown: treated as hidden.
      return {
        status: isDeckStatus(status) ? status : 'hidden',
        ownerPerson: id(row['customer_id']),
      }
    },
    async follows(person, deckId) {
      const result = await (
        await database()
      ).execute(
        sql`SELECT 1 FROM follows f JOIN editions e ON e.id = f.edition_id WHERE f.customer_id = ${person} AND e.deck_id = ${deckId} LIMIT 1`,
      )
      return result.rows.length > 0
    },
    async author(person) {
      const row = (
        await (
          await database()
        ).execute(sql`SELECT id, handle FROM authors WHERE customer_id = ${person}`)
      ).rows[0]
      const authorId = id(row?.['id'])
      const handle = row?.['handle']
      return authorId !== null && typeof handle === 'string' ? { id: authorId, handle } : null
    },
    async paths(deckIds) {
      const found = new Map<number, { handle: string; deckId: string }>()
      if (deckIds.length === 0) return found
      const result = await (
        await database()
      ).execute(
        sql`SELECT d.id, a.handle, d.deck_id FROM decks d JOIN authors a ON a.id = d.author_id
          WHERE d.id IN (${sql.join(
            deckIds.map((deckId) => sql`${deckId}`),
            sql`, `,
          )})`,
      )
      for (const row of result.rows) {
        const deck = id(row['id'])
        const handle = row['handle']
        const deckId = row['deck_id']
        if (deck !== null && typeof handle === 'string' && typeof deckId === 'string')
          found.set(deck, { handle, deckId })
      }
      return found
    },
  }
}
