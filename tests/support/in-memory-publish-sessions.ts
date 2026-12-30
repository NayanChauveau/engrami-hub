import type { PublishSessionsStore } from '../../src/modules/decks/application/ports'
import type { RecordId } from '../../src/modules/decks/domain/model'
import type { Provenance } from '../../src/modules/decks/domain/trusted-publishing'

interface Row {
  deck: RecordId
  tokenHash: string
  jti: string
  expiresAt: Date
  source: Provenance
  revoked: boolean
}

/**
 * The publish sessions store in memory, with the Postgres one's rules: one row per `jti` (a second
 * `create` with it is `jti_used`, even once that row is revoked), revoked or expired rows found by
 * no token, and the purge of expired rows only.
 */
export function inMemoryPublishSessions() {
  const rows = new Map<string, Row>()
  const store: PublishSessionsStore & { rows: Map<string, Row> } = {
    rows,
    create: async ({ deck, tokenHash, jti, expiresAt, source }) => {
      if (rows.has(jti)) return 'jti_used'
      rows.set(jti, { deck, tokenHash, jti, expiresAt, source: { ...source }, revoked: false })
      return 'created'
    },
    byTokenHash: async (hash, at) => {
      for (const row of rows.values())
        if (row.tokenHash === hash && !row.revoked && row.expiresAt.getTime() > at.getTime())
          return { deck: row.deck, source: { ...row.source } }
      return null
    },
    revokeDeck: async (deck) => {
      for (const row of rows.values()) if (row.deck === deck) row.revoked = true
    },
    purgeExpired: async (at) => {
      let purged = 0
      for (const [jti, row] of rows)
        if (row.expiresAt.getTime() <= at.getTime()) {
          rows.delete(jti)
          purged++
        }
      return purged
    },
  }
  return store
}
