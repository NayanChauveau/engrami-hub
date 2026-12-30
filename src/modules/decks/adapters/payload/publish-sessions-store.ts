import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import type { PublishSessionsStore } from '../../application/ports'
import type { Provenance } from '../../domain/trusted-publishing'
import { transactionDb } from './transaction-db'

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** The `source_*` columns of a row (a session's, or a version's) as a `Provenance`. */
export const provenanceOf = (row: Record<string, unknown>): Provenance => ({
  repositoryId: Number(row['source_repository_id']),
  repository: text(row['source_repository']),
  private: row['source_private'] === true,
  sha: text(row['source_sha']),
  ref: text(row['source_ref']),
  workflowRef: text(row['source_workflow_ref']),
  runUrl: text(row['source_run_url']),
})

/** Marks the deck's live sessions revoked (one statement; the rows stay until they expire). */
export const revokeSessionsOf = (deck: number) =>
  sql`UPDATE deck_publish_sessions SET revoked_at = now(), updated_at = now()
    WHERE deck_id = ${deck} AND revoked_at IS NULL`

/**
 * Publish sessions on Postgres through Payload's drizzle. `create` relies on the unique index on
 * `jti` (`ON CONFLICT DO NOTHING`), never on a read first: of two exchanges of one OIDC token, run
 * together or not, exactly one creates a session; revoking a session keeps its row (and its `jti`)
 * until it expired and was purged. With `req`, joins that request's transaction.
 */
export function payloadPublishSessionsStore(
  payload: Payload,
  req?: Partial<PayloadRequest>,
): PublishSessionsStore {
  const run = async (query: ReturnType<typeof sql>) =>
    (await transactionDb(payload, req)).execute(query)
  return {
    async create({ deck, tokenHash, jti, expiresAt, source }) {
      const now = new Date().toISOString()
      const created = await run(
        sql`INSERT INTO deck_publish_sessions
            (deck_id, token_hash, jti, expires_at, source_repository_id, source_repository,
             source_private, source_sha, source_ref, source_workflow_ref, source_run_url,
             created_at, updated_at)
          VALUES (${deck}, ${tokenHash}, ${jti}, ${expiresAt.toISOString()}, ${source.repositoryId},
            ${source.repository}, ${source.private}, ${source.sha}, ${source.ref},
            ${source.workflowRef}, ${source.runUrl}, ${now}, ${now})
          ON CONFLICT (jti) DO NOTHING RETURNING id`,
      )
      return created.rows.length > 0 ? 'created' : 'jti_used'
    },
    async byTokenHash(hash, at) {
      const row = (
        await run(
          sql`SELECT deck_id, source_repository_id, source_repository, source_private, source_sha,
              source_ref, source_workflow_ref, source_run_url
            FROM deck_publish_sessions
            WHERE token_hash = ${hash} AND expires_at > ${at.toISOString()}
              AND revoked_at IS NULL`,
        )
      ).rows[0]
      return row ? { deck: Number(row['deck_id']), source: provenanceOf(row) } : null
    },
    async revokeDeck(deck) {
      // Marked, not deleted: the row keeps its `jti` used until the purge, after it expired.
      await run(revokeSessionsOf(deck))
    },
    async purgeExpired(at) {
      const result = await run(
        sql`DELETE FROM deck_publish_sessions WHERE expires_at <= ${at.toISOString()} RETURNING id`,
      )
      return result.rows.length
    },
  }
}

/** Deletes the publish sessions of every deck of the customer's author (an account deletion). */
export async function removePublishSessionsOfCustomer(
  payload: Payload,
  customer: number,
  req?: Partial<PayloadRequest>,
): Promise<number> {
  const result = await (
    await transactionDb(payload, req)
  ).execute(
    sql`DELETE FROM deck_publish_sessions WHERE deck_id IN (
        SELECT d.id FROM decks d JOIN authors a ON a.id = d.author_id WHERE a.customer_id = ${customer}
      ) RETURNING id`,
  )
  return result.rows.length
}
