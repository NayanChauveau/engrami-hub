import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import {
  DEFAULT_PUBLISH_WORKFLOW,
  type BrokenReason,
  type DeckLink,
  type GithubLinksStore,
  type PendingPick,
  type PickableRepository,
} from '../../application/github-links'
import { isDeckStatus } from '../../domain/status'
import { payloadPublishSessionsStore, revokeSessionsOf } from './publish-sessions-store'
import { transactionDb } from './transaction-db'

const id = (value: unknown): number | null => {
  const number = Number(value)
  return value !== null && value !== undefined && Number.isSafeInteger(number) ? number : null
}
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** The states' lifetime: 10 minutes from their creation. */
const STATE_MS = 10 * 60 * 1000

const dateOrNull = (value: unknown): Date | null => {
  const date =
    value instanceof Date
      ? value
      : typeof value === 'string' && value !== ''
        ? new Date(value)
        : null
  return date && !Number.isNaN(date.getTime()) ? date : null
}

/** The columns `linkOf` reads, prefixed with `l.` when the query joins other tables. */
const LINK_COLUMNS = sql.raw(
  `l.deck_id, l.installation, l.repository_id, l.owner, l.name, l.owner_id, l.default_branch,
   l.private, l.broken, l.suggestions, l.publishing, l.publish_branch, l.publish_workflow,
   l.last_verified_publish_at`,
)

const linkOf = (row: Record<string, unknown>): DeckLink => ({
  deck: id(row['deck_id']) ?? 0,
  installation: id(row['installation']) ?? 0,
  repositoryId: id(row['repository_id']) ?? 0,
  owner: text(row['owner']),
  name: text(row['name']),
  ownerId: id(row['owner_id']) ?? 0,
  defaultBranch: text(row['default_branch']),
  private: row['private'] === true,
  broken:
    row['broken'] === 'uninstalled' || row['broken'] === 'issues_disabled' ? row['broken'] : null,
  publishing: row['publishing'] === true,
  suggestions: row['suggestions'] === true,
  publishBranch: text(row['publish_branch']),
  publishWorkflow: text(row['publish_workflow']),
  lastVerifiedPublishAt: dateOrNull(row['last_verified_publish_at']),
})

/** The repositories of a state row as stored (a JSON array), or an empty list. */
const repositoriesOf = (value: unknown): PickableRepository[] => {
  const list: unknown = typeof value === 'string' ? JSON.parse(value) : value
  if (!Array.isArray(list)) return []
  return list.flatMap((entry: unknown) => {
    const repository = Object(entry) as Record<string, unknown>
    const repositoryId = id(repository['id'])
    return repositoryId === null
      ? []
      : [
          {
            id: repositoryId,
            owner: text(repository['owner']),
            name: text(repository['name']),
            installation: id(repository['installation']) ?? 0,
            ownerId: id(repository['ownerId']) ?? 0,
            defaultBranch: text(repository['defaultBranch']),
            private: repository['private'] === true,
          },
        ]
  })
}

const pendingOf = (row: Record<string, unknown>): PendingPick | null => {
  const deck = id(row['deck_id'])
  return deck === null ? null : { deck, repositories: repositoriesOf(row['repositories']) }
}

/**
 * Deck → repository links and their linking states on Postgres through Payload's drizzle. A state
 * is used by one conditional `UPDATE … RETURNING`, so two simultaneous callbacks cannot both win.
 * Linking again keeps the settings when the repository id is the same, in the same `INSERT … ON
 * CONFLICT` (the `SET` reads the row as it was). With `req`, joins that request's transaction.
 */
export function payloadGithubLinksStore(
  payload: Payload,
  options: { token: () => string; hash: (token: string) => string },
  req?: Partial<PayloadRequest>,
): GithubLinksStore {
  const run = async (query: ReturnType<typeof sql>) =>
    (await transactionDb(payload, req)).execute(query)
  const stamp = (date: Date) => date.toISOString()
  return {
    async forDeck(deck) {
      const row = (
        await run(sql`SELECT ${LINK_COLUMNS} FROM deck_github_links l WHERE l.deck_id = ${deck}`)
      ).rows[0]
      return row ? linkOf(row) : null
    },
    async linked(decks) {
      if (decks.length === 0) return new Set()
      const rows = (
        await run(
          sql`SELECT deck_id FROM deck_github_links WHERE deck_id IN (${sql.join(
            decks.map((deck) => sql`${deck}`),
            sql`, `,
          )})`,
        )
      ).rows
      return new Set(rows.flatMap((row) => id(row['deck_id']) ?? []))
    },
    async save({
      deck,
      installation,
      repositoryId,
      owner,
      name,
      ownerId,
      defaultBranch,
      private: isPrivate,
      linkedBy,
      at,
    }) {
      const now = stamp(at)
      // Each setting: the row's own when the repository id did not change, the default otherwise.
      const kept = (column: string) =>
        sql.raw(
          `${column} = CASE WHEN l.repository_id = EXCLUDED.repository_id
            THEN l.${column} ELSE EXCLUDED.${column} END`,
        )
      // In the same statement: the deck's publish sessions are revoked unless the link it had was
      // to this same repository (data-modifying CTEs all see the row as it was before the insert).
      const row = (
        await run(
          sql`WITH revoked AS (
            UPDATE deck_publish_sessions SET revoked_at = now(), updated_at = now()
            WHERE deck_id = ${deck} AND revoked_at IS NULL AND NOT EXISTS (
              SELECT 1 FROM deck_github_links
              WHERE deck_id = ${deck} AND repository_id = ${repositoryId}
            )
          )
          INSERT INTO deck_github_links AS l
            (deck_id, installation, repository_id, owner, name, owner_id, default_branch, private,
             linked_at, linked_by_id, broken, suggestions, publishing, publish_branch,
             publish_workflow, last_verified_publish_at, created_at, updated_at)
          VALUES (${deck}, ${installation}, ${repositoryId}, ${owner}, ${name}, ${ownerId},
            ${defaultBranch}, ${isPrivate}, ${now}, ${linkedBy}, NULL, false, true,
            ${defaultBranch}, ${DEFAULT_PUBLISH_WORKFLOW}, NULL, ${now}, ${now})
          ON CONFLICT (deck_id) DO UPDATE SET ${kept('suggestions')}, ${kept('publishing')},
            ${kept('publish_branch')}, ${kept('publish_workflow')},
            ${kept('last_verified_publish_at')},
            installation = EXCLUDED.installation,
            repository_id = EXCLUDED.repository_id, owner = EXCLUDED.owner, name = EXCLUDED.name,
            owner_id = EXCLUDED.owner_id, default_branch = EXCLUDED.default_branch,
            private = EXCLUDED.private,
            linked_at = EXCLUDED.linked_at, linked_by_id = EXCLUDED.linked_by_id, broken = NULL,
            updated_at = EXCLUDED.updated_at
          RETURNING ${LINK_COLUMNS}`,
        )
      ).rows[0]
      if (!row) throw new Error(`Deck ${deck}: the link was not written`)
      return linkOf(row)
    },
    async remove(deck) {
      await run(sql`DELETE FROM deck_github_links WHERE deck_id = ${deck}`)
      // Publishing from GitHub stops at once: the deck's unexpired `ens_` tokens are revoked.
      await payloadPublishSessionsStore(payload, req).revokeDeck(deck)
    },
    async knownRepository(repositoryId) {
      const found = await run(
        sql`SELECT EXISTS (
            SELECT 1 FROM deck_github_links WHERE repository_id = ${repositoryId}
          ) OR EXISTS (
            SELECT 1 FROM versions WHERE source_repository_id = ${repositoryId}
          ) AS known`,
      )
      return found.rows[0]?.['known'] === true
    },
    async publishCandidates(repositoryId, deckId) {
      const found = await run(
        sql`SELECT ${LINK_COLUMNS}, a.handle, d.status
          FROM deck_github_links l
          JOIN decks d ON d.id = l.deck_id
          JOIN authors a ON a.id = d.author_id
          WHERE l.repository_id = ${repositoryId} AND l.publishing = true AND d.deck_id = ${deckId}
          ORDER BY a.handle`,
      )
      return found.rows.flatMap((row) => {
        const status = row['status']
        return isDeckStatus(status)
          ? [
              {
                deck: id(row['deck_id']) ?? 0,
                handle: text(row['handle']),
                status,
                link: linkOf(row),
              },
            ]
          : []
      })
    },
    async updateSettings(deck, settings) {
      const set = [
        settings.publishing === undefined ? null : sql`publishing = ${settings.publishing}`,
        settings.suggestions === undefined ? null : sql`suggestions = ${settings.suggestions}`,
        settings.publishBranch === undefined
          ? null
          : sql`publish_branch = ${settings.publishBranch}`,
        settings.publishWorkflow === undefined
          ? null
          : sql`publish_workflow = ${settings.publishWorkflow}`,
      ].filter((part) => part !== null)
      if (set.length === 0) return
      await run(
        sql`UPDATE deck_github_links SET ${sql.join(set, sql`, `)}, updated_at = now()
          WHERE deck_id = ${deck}`,
      )
      // Publishing turned off: the tokens already given stop working at once.
      if (settings.publishing === false) await run(revokeSessionsOf(deck))
    },
    async verifiedPublish(deck, at, seen) {
      await run(
        sql`UPDATE deck_github_links SET last_verified_publish_at = ${stamp(at)},
            owner = ${seen.owner}, name = ${seen.name}, private = ${seen.private}, updated_at = now()
          WHERE deck_id = ${deck}`,
      )
    },
    async markBroken(deck, reason: BrokenReason) {
      await run(
        sql`UPDATE deck_github_links SET broken = ${reason}, updated_at = now() WHERE deck_id = ${deck}`,
      )
    },
    async refreshName(deck, owner, name, details = {}) {
      // COALESCE keeps what the answer did not carry.
      await run(
        sql`UPDATE deck_github_links SET owner = ${owner}, name = ${name},
            owner_id = COALESCE(${details.ownerId ?? null}::numeric, owner_id),
            default_branch = COALESCE(${details.defaultBranch ?? null}::varchar, default_branch),
            private = COALESCE(${details.private ?? null}::boolean, private),
            updated_at = now()
          WHERE deck_id = ${deck} AND (owner <> ${owner} OR name <> ${name}
            OR owner_id IS DISTINCT FROM COALESCE(${details.ownerId ?? null}::numeric, owner_id)
            OR default_branch IS DISTINCT FROM COALESCE(${details.defaultBranch ?? null}::varchar, default_branch)
            OR private IS DISTINCT FROM COALESCE(${details.private ?? null}::boolean, private))`,
      )
    },
    async newState(customer, deck, at) {
      const token = options.token()
      const now = stamp(at)
      // Old states (used or not) are of no use a day after they expired.
      await purgeExpiredGithubLinkStates(payload, at, req)
      await run(
        sql`INSERT INTO github_link_states (token_hash, customer_id, deck_id, expires_at, created_at, updated_at)
          VALUES (${options.hash(token)}, ${customer}, ${deck}, ${stamp(new Date(at.getTime() + STATE_MS))}, ${now}, ${now})`,
      )
      return token
    },
    async takeState(state, customer, at) {
      const row = (
        await run(
          sql`UPDATE github_link_states SET used_at = ${stamp(at)}, updated_at = ${stamp(at)}
            WHERE token_hash = ${options.hash(state)} AND customer_id = ${customer}
              AND used_at IS NULL AND expires_at > ${stamp(at)}
            RETURNING deck_id`,
        )
      ).rows[0]
      return id(row?.['deck_id'])
    },
    async keepRepositories(state, repositories) {
      await run(
        sql`UPDATE github_link_states SET repositories = ${JSON.stringify(repositories)}::jsonb, updated_at = now()
          WHERE token_hash = ${options.hash(state)} AND used_at IS NOT NULL AND picked_at IS NULL`,
      )
    },
    async pending(state, customer, at) {
      const row = (
        await run(
          sql`SELECT deck_id, repositories FROM github_link_states
            WHERE token_hash = ${options.hash(state)} AND customer_id = ${customer}
              AND used_at IS NOT NULL AND picked_at IS NULL AND repositories IS NOT NULL
              AND expires_at > ${stamp(at)}`,
        )
      ).rows[0]
      return row ? pendingOf(row) : null
    },
    async takePick(state, customer, at) {
      const row = (
        await run(
          sql`UPDATE github_link_states SET picked_at = ${stamp(at)}, updated_at = ${stamp(at)}
            WHERE token_hash = ${options.hash(state)} AND customer_id = ${customer}
              AND used_at IS NOT NULL AND picked_at IS NULL AND repositories IS NOT NULL
              AND expires_at > ${stamp(at)}
            RETURNING deck_id, repositories`,
        )
      ).rows[0]
      return row ? pendingOf(row) : null
    },
  }
}

/**
 * Deletes the links of every deck of the customer's author (an account deletion): a link nobody can
 * remove would go on pointing at the deleted account's repository. In the request's transaction.
 */
/** Deletes the linking states (used or not) that expired more than a day before `at`. */
export async function purgeExpiredGithubLinkStates(
  payload: Payload,
  at: Date,
  req?: Partial<PayloadRequest>,
): Promise<number> {
  const result = await (
    await transactionDb(payload, req)
  ).execute(
    sql`DELETE FROM github_link_states WHERE expires_at < ${new Date(at.getTime() - 24 * 60 * 60 * 1000).toISOString()} RETURNING id`,
  )
  return result.rows.length
}

export async function removeGithubLinksOfCustomer(
  payload: Payload,
  customer: number,
  req?: Partial<PayloadRequest>,
): Promise<number> {
  const result = await (
    await transactionDb(payload, req)
  ).execute(
    sql`DELETE FROM deck_github_links WHERE deck_id IN (
        SELECT d.id FROM decks d JOIN authors a ON a.id = d.author_id WHERE a.customer_id = ${customer}
      ) RETURNING id`,
  )
  return result.rows.length
}
