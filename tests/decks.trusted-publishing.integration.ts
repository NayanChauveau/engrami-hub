import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { createLocalReq, getPayload, initTransaction, killTransaction } from 'payload'
import config from '../src/payload.config'
import { closeAuth } from '../src/modules/accounts/server'
import { payloadCatalogueStore } from '../src/modules/decks/adapters/payload/catalogue-store'
import { payloadGithubLinksStore } from '../src/modules/decks/adapters/payload/github-links-store'
import { payloadPublishSessionsStore } from '../src/modules/decks/adapters/payload/publish-sessions-store'
import { payloadPublishStore } from '../src/modules/decks/adapters/payload/publish-store'
import { transactionDb } from '../src/modules/decks/adapters/payload/transaction-db'
import type { NewVersion } from '../src/modules/decks/application/publish'
import type { Provenance } from '../src/modules/decks/domain/trusted-publishing'
import { chooseHandle, createDeck, pendingDecks } from '../src/modules/decks/server'

// Verified publishing's storage on the real database: the link's settings (the migration of the
// links made by Suggest a fix, kept on a relink of the same repository, reset for another), the
// links that may publish a deck, the publish sessions (one per OIDC `jti` under concurrency, the
// expiry, the revocation with the link and with the account) and a version's provenance, written
// with it or added once, never over another.
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const payload = await getPayload({ config })
const db = payload.db.drizzle
const rows = async (query: ReturnType<typeof sql>) =>
  ((await db.execute(query)) as { rows: Record<string, unknown>[] }).rows
const u = randomUUID().slice(0, 6)
const failures: string[] = []
const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
const links = payloadGithubLinksStore(payload, {
  token: () => randomBytes(32).toString('base64url'),
  hash: sha256,
})
const sessions = payloadPublishSessionsStore(payload)
const T0 = new Date('2026-12-29T10:00:00Z')
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000)

/** Runs one case; a failure is reported and the next case still runs (all listed at the end). */
async function check(name: string, work: () => Promise<void>) {
  try {
    await work()
    console.log(`  ✔ ${name}`)
  } catch (error) {
    failures.push(name)
    const message = error instanceof Error ? error.message.split('\n').slice(0, 8).join(' ') : ''
    console.log(`  ✖ ${name}: ${message || String(error)}`)
  }
}

const customer = (label: string) =>
  payload.create({
    collection: 'customers',
    data: {
      authUserId: randomUUID(),
      email: `${label}-${u}-${randomUUID().slice(0, 4)}@example.test`,
    },
  })

/** A deck `deckId` of a fresh author (`handle` from `label`). */
async function deck(label: string, deckId = 'demo-deck') {
  const owner = await customer(`tp-${label}`)
  const handle = `tp-${label}-${u}`
  await chooseHandle(payload, owner.id, handle)
  const created = await createDeck(payload, owner.id, deckId, [`anatomie-${u}`])
  return { id: created.deck.id, owner: owner.id, handle }
}

const link = (d: { id: number; owner: number }, repositoryId: number, defaultBranch = 'main') =>
  links.save({
    deck: d.id,
    installation: 1,
    repositoryId,
    owner: 'octo-author',
    name: 'verbs-deck',
    ownerId: 1000,
    defaultBranch,
    private: false,
    linkedBy: d.owner,
    at: T0,
  })

const settingsOf = async (deckId: number) => {
  const found = await links.forDeck(deckId)
  return found
    ? [
        found.publishing,
        found.suggestions,
        found.publishBranch,
        found.publishWorkflow,
        found.lastVerifiedPublishAt?.toISOString() ?? null,
      ]
    : null
}

const source = (sha: string, repositoryId = 5_000_000_002): Provenance => ({
  repositoryId,
  repository: 'octo-author/verbs-deck',
  private: false,
  sha,
  ref: 'refs/heads/main',
  workflowRef: 'octo-author/verbs-deck/.github/workflows/deck.yml@refs/heads/main',
  runUrl: 'https://github.com/octo-author/verbs-deck/actions/runs/1/attempts/1',
})

const session = (deckId: number, jti: string, expiresAt = minutes(60)) => ({
  deck: deckId,
  tokenHash: sha256(randomBytes(32).toString('base64url')),
  jti,
  expiresAt,
  source: source('a'.repeat(40)),
})

/** A version of the deck's edition `fr`, through the publish store (`source` when given). */
async function version(deckId: number, stamp: string, provenance?: Provenance) {
  const store = payloadPublishStore(payload)
  const before = await store.edition(deckId, 'fr')
  const input: NewVersion = {
    deck: deckId,
    edition: 'fr',
    version: stamp,
    summary: {
      name: 'Verbs',
      description: null,
      languages: ['fr'],
      license: null,
      homepage: null,
      notes: 0,
      size: 0,
      search: 'verbs',
    },
    preview: { notetypes: [], notes: [], media: [], language: 'fr' },
    notes: [],
    notetypes: [],
    files: { 'deck.json': { sha256: sha256(`${deckId}-${stamp}`), size: 10 } },
    deckJsonSha256: sha256(`${deckId}-${stamp}`),
    contentSha256: sha256(`content-${deckId}-${stamp}`),
    expectedLatest: before?.latest?.id ?? null,
    received: [],
    linked: [],
    ...(provenance ? { source: provenance } : {}),
  }
  assert.equal(await store.record(input), 'created')
  const latest = (await store.edition(deckId, 'fr'))?.latest
  assert.ok(latest)
  return latest
}

const versionSource = async (id: number) =>
  (
    await rows(
      sql`SELECT source_repository_id, source_repository, source_private, source_sha, source_ref,
          source_workflow_ref, source_run_url FROM versions WHERE id = ${id}`,
    )
  )[0]

try {
  await check(
    'migrated existing links keep suggestions on and publishing off with the default branch',
    async () => {
      // As `payload migrate` runs a migration: in a transaction, here rolled back at the end, so
      // the database is left as it was. The link is written as Suggest a fix left it.
      const d = await deck('migrated')
      const migration = await import('../src/migrations/20261231_000500_trusted_publishing')
      const req = await createLocalReq({}, payload)
      await initTransaction(req)
      try {
        const tx = await transactionDb(payload, req)
        await migration.down({ db: tx, payload, req })
        await tx.execute(
          sql`INSERT INTO deck_github_links (deck_id, installation, repository_id, owner, name,
              owner_id, default_branch, private, linked_at, created_at, updated_at)
            VALUES (${d.id}, 1, 77, 'octo-author', 'verbs-deck', 1000, 'trunk', false, now(), now(), now())`,
        )
        await migration.up({ db: tx, payload, req })
        const store = payloadGithubLinksStore(payload, { token: () => 'unused', hash: sha256 }, req)
        const migrated = await store.forDeck(d.id)
        assert.deepEqual(
          [
            migrated?.suggestions,
            migrated?.publishing,
            migrated?.publishBranch,
            migrated?.publishWorkflow,
            migrated?.lastVerifiedPublishAt,
          ],
          [true, false, 'trunk', 'deck.yml', null],
        )
        const [column] = (
          await tx.execute(
            sql`SELECT is_nullable FROM information_schema.columns
              WHERE table_name = 'deck_github_links' AND column_name = 'publish_branch'`,
          )
        ).rows
        assert.equal(column?.['is_nullable'], 'NO')
      } finally {
        await killTransaction(req)
      }
      assert.equal(await links.forDeck(d.id), null, 'rolled back')
    },
  )

  await check(
    'a new link has publishing on and suggestions off, the default branch and deck.yml',
    async () => {
      const d = await deck('fresh')
      const saved = await link(d, 11, 'trunk')
      assert.deepEqual(
        [saved.publishing, saved.suggestions, saved.publishBranch, saved.publishWorkflow],
        [true, false, 'trunk', 'deck.yml'],
      )
      assert.equal(saved.lastVerifiedPublishAt, null)
      assert.deepEqual(await links.forDeck(d.id), saved)
    },
  )

  await check(
    'relinking the same repository keeps the settings; another repository resets them',
    async () => {
      const d = await deck('relink')
      await link(d, 21)
      // Every setting away from its default, so that a kept one and a reset one differ.
      await links.updateSettings(d.id, {
        publishing: false,
        suggestions: true,
        publishBranch: 'release',
        publishWorkflow: 'publish.yaml',
      })
      await links.verifiedPublish(d.id, minutes(3), {
        owner: 'octo-renamed',
        name: 'verbs',
        private: true,
      })
      const seen = await links.forDeck(d.id)
      assert.deepEqual(
        [seen?.owner, seen?.name, seen?.private],
        ['octo-renamed', 'verbs', true],
        'the verified publish refreshed the name and privacy',
      )
      const again = await link(d, 21, 'trunk')
      const expected = [false, true, 'release', 'publish.yaml', minutes(3).toISOString()]
      assert.deepEqual(
        [
          again.publishing,
          again.suggestions,
          again.publishBranch,
          again.publishWorkflow,
          again.lastVerifiedPublishAt?.toISOString(),
        ],
        expected,
      )
      assert.deepEqual(await settingsOf(d.id), expected)
      assert.equal((await links.forDeck(d.id))?.defaultBranch, 'trunk')
      // Another repository: the defaults again, publishing on.
      await link(d, 22, 'trunk')
      assert.deepEqual(await settingsOf(d.id), [true, false, 'trunk', 'deck.yml', null])
      // A partial update touches only what it names; an empty one changes nothing.
      await links.updateSettings(d.id, { suggestions: true })
      await links.updateSettings(d.id, {})
      assert.deepEqual(await settingsOf(d.id), [true, true, 'trunk', 'deck.yml', null])
    },
  )

  await check(
    'publishCandidates lists only publishing links of that repository id and deck id',
    async () => {
      const repository = 31_000 + Math.floor(Math.random() * 1000)
      const first = await deck('cand-a', `verbs-${u}`)
      const second = await deck('cand-b', `verbs-${u}`)
      const off = await deck('cand-off', `verbs-${u}`)
      const otherDeck = await deck('cand-other', `nouns-${u}`)
      const otherRepository = await deck('cand-repo', `verbs-${u}`)
      for (const d of [first, second, off, otherDeck]) await link(d, repository)
      await link(otherRepository, repository + 1)
      // A new link publishes by default; this one was turned off.
      await links.updateSettings(off.id, { publishing: false })
      await db.execute(sql`UPDATE decks SET status = 'approved' WHERE id = ${second.id}`)
      const found = await links.publishCandidates(repository, `verbs-${u}`)
      assert.deepEqual(
        found.map((one) => [one.deck, one.handle, one.status, one.link.repositoryId]),
        [
          [first.id, first.handle, 'pending', repository],
          [second.id, second.handle, 'approved', repository],
        ],
      )
      assert.ok(found.every((one) => one.link.publishing))
      assert.deepEqual(await links.publishCandidates(repository, `absent-${u}`), [])
    },
  )

  await check(
    'knownRepository: a link of any deck or setting, or a verified version, never a stranger',
    async () => {
      const repository = 33_000 + Math.floor(Math.random() * 1000)
      assert.equal(await links.knownRepository(repository), false)
      const d = await deck('known', `known-${u}`)
      await link(d, repository)
      await links.updateSettings(d.id, { publishing: false })
      assert.equal(await links.knownRepository(repository), true)
      // Unlinked before any verified publish: a stranger again.
      await links.remove(d.id)
      assert.equal(await links.knownRepository(repository), false)
      // A verified version keeps it known after the unlink.
      await version(d.id, '2026.03', source('7'.repeat(40), repository))
      assert.equal(await links.knownRepository(repository), true)
      assert.equal(await links.knownRepository(repository + 1), false)
    },
  )

  await check('a second session with the same jti is jti_used', async () => {
    const d = await deck('jti')
    const jti = `jti-${u}`
    assert.equal(await sessions.create(session(d.id, jti)), 'created')
    assert.equal(await sessions.create(session(d.id, jti)), 'jti_used')
    // Concurrent exchanges of one OIDC token: the unique index lets exactly one through.
    const raced = `raced-${u}`
    const answers = await Promise.all(
      Array.from({ length: 6 }, () => sessions.create(session(d.id, raced))),
    )
    assert.equal(answers.filter((answer) => answer === 'created').length, 1)
    assert.equal(
      (await rows(sql`SELECT 1 FROM deck_publish_sessions WHERE jti = ${raced}`)).length,
      1,
    )
  })

  await check('byTokenHash ignores an expired session', async () => {
    const d = await deck('expiry')
    const live = session(d.id, `live-${u}`, minutes(60))
    await sessions.create(live)
    assert.deepEqual(await sessions.byTokenHash(live.tokenHash, minutes(59)), {
      deck: d.id,
      source: live.source,
    })
    assert.equal(await sessions.byTokenHash(live.tokenHash, minutes(60)), null)
    assert.equal(await sessions.byTokenHash(sha256('unknown'), minutes(1)), null)
    // Only the hash is stored, never a token.
    const [row] = await rows(
      sql`SELECT token_hash FROM deck_publish_sessions WHERE jti = ${live.jti}`,
    )
    assert.equal(row?.['token_hash'], live.tokenHash)
    // The purge removes the expired sessions and keeps the others.
    const old = session(d.id, `old-${u}`, minutes(-1))
    await sessions.create(old)
    assert.ok((await sessions.purgeExpired(T0)) >= 1)
    assert.equal(
      (await rows(sql`SELECT 1 FROM deck_publish_sessions WHERE jti = ${old.jti}`)).length,
      0,
    )
    assert.equal(
      (await rows(sql`SELECT 1 FROM deck_publish_sessions WHERE jti = ${live.jti}`)).length,
      1,
    )
  })

  await check("revokeDeck removes the deck's sessions", async () => {
    const d = await deck('revoke')
    const other = await deck('revoke-other')
    const mine = session(d.id, `rv-${u}`)
    const theirs = session(other.id, `rv-other-${u}`)
    await sessions.create(mine)
    await sessions.create(theirs)
    await sessions.revokeDeck(d.id)
    assert.equal(await sessions.byTokenHash(mine.tokenHash, minutes(1)), null)
    assert.ok(await sessions.byTokenHash(theirs.tokenHash, minutes(1)))
    // Unlinking the deck revokes them too.
    await link(other, 41)
    await links.remove(other.id)
    assert.equal(await sessions.byTokenHash(theirs.tokenHash, minutes(1)), null)
    // And a deck deleted takes its sessions with it.
    const gone = await deck('revoke-gone')
    await sessions.create(session(gone.id, `rv-gone-${u}`))
    await db.execute(sql`DELETE FROM decks WHERE id = ${gone.id}`)
    assert.equal(
      (await rows(sql`SELECT 1 FROM deck_publish_sessions WHERE deck_id = ${gone.id}`)).length,
      0,
    )
  })

  await check(
    'a revoked jti is still jti_used: unlinking and relinking does not reopen it',
    async () => {
      const d = await deck('replay')
      await link(d, 51)
      const first = session(d.id, `replay-${u}`)
      assert.equal(await sessions.create(first), 'created')
      await links.remove(d.id)
      assert.equal(await sessions.byTokenHash(first.tokenHash, minutes(1)), null)
      // The row stays, marked, until it expires: the same OIDC token cannot be exchanged again.
      const [kept] = await rows(
        sql`SELECT revoked_at FROM deck_publish_sessions WHERE jti = ${first.jti}`,
      )
      assert.ok(kept?.['revoked_at'], 'revoked, not deleted')
      await link(d, 51)
      assert.equal(await sessions.create(session(d.id, first.jti)), 'jti_used')
      assert.equal(await sessions.byTokenHash(first.tokenHash, minutes(1)), null)
      // Revoking twice keeps the first mark; the purge deletes the row once it expired.
      await sessions.revokeDeck(d.id)
      assert.ok((await sessions.purgeExpired(minutes(61))) >= 1)
      assert.equal(
        (await rows(sql`SELECT 1 FROM deck_publish_sessions WHERE jti = ${first.jti}`)).length,
        0,
      )
    },
  )

  await check(
    "linking another repository revokes the deck's sessions; the same one keeps them",
    async () => {
      const d = await deck('repo-change')
      await link(d, 61)
      const live = session(d.id, `repo-same-${u}`)
      await sessions.create(live)
      await link(d, 61, 'trunk')
      assert.ok(await sessions.byTokenHash(live.tokenHash, minutes(1)), 'same repository: kept')
      await link(d, 62)
      assert.equal(await sessions.byTokenHash(live.tokenHash, minutes(1)), null)
      assert.equal(await sessions.create(session(d.id, live.jti)), 'jti_used')
      // A session opened for the new repository works.
      const next = session(d.id, `repo-next-${u}`)
      await sessions.create(next)
      assert.ok(await sessions.byTokenHash(next.tokenHash, minutes(1)))
    },
  )

  await check(
    "turning publishing off revokes the deck's sessions; other settings do not",
    async () => {
      const d = await deck('publishing-off')
      await link(d, 71)
      const live = session(d.id, `off-${u}`)
      await sessions.create(live)
      await links.updateSettings(d.id, { suggestions: true, publishBranch: 'release' })
      await links.updateSettings(d.id, { publishing: true })
      assert.ok(await sessions.byTokenHash(live.tokenHash, minutes(1)), 'still valid')
      await links.updateSettings(d.id, { publishing: false })
      assert.equal(await sessions.byTokenHash(live.tokenHash, minutes(1)), null)
      assert.equal(await sessions.create(session(d.id, live.jti)), 'jti_used')
    },
  )

  await check('attachSource writes once and never over an existing source', async () => {
    const d = await deck('source')
    const plain = await version(d.id, '2026.01')
    assert.equal(plain.hasSource, false)
    assert.equal((await versionSource(plain.id))?.['source_sha'], null)
    // Two verified publishes of the same content at once: one writes.
    const answers = await Promise.all([
      payloadPublishStore(payload).attachSource(plain.id, source('b'.repeat(40))),
      payloadPublishStore(payload).attachSource(plain.id, source('c'.repeat(40))),
    ])
    assert.equal(answers.filter(Boolean).length, 1)
    const first = (await versionSource(plain.id))?.['source_sha']
    assert.ok(first === 'b'.repeat(40) || first === 'c'.repeat(40))
    assert.equal(
      await payloadPublishStore(payload).attachSource(plain.id, source('d'.repeat(40))),
      false,
    )
    assert.equal((await versionSource(plain.id))?.['source_sha'], first, 'the first proof stands')
    assert.equal((await payloadPublishStore(payload).edition(d.id, 'fr'))?.latest?.hasSource, true)
    // A version recorded by a verified publish carries its source from the start.
    const verified = await version(d.id, '2026.02', source('e'.repeat(40), 61))
    assert.equal(verified.hasSource, true)
    const stored = await versionSource(verified.id)
    assert.deepEqual(
      [
        Number(stored?.['source_repository_id']),
        stored?.['source_repository'],
        stored?.['source_private'],
        stored?.['source_sha'],
        stored?.['source_ref'],
        stored?.['source_workflow_ref'],
        stored?.['source_run_url'],
      ],
      Object.values(source('e'.repeat(40), 61)),
    )
    assert.equal(
      await payloadPublishStore(payload).attachSource(verified.id, source('f'.repeat(40))),
      false,
    )
  })

  await check(
    'the deck page and the review list read the source recorded on each version',
    async () => {
      const d = await deck('page')
      await version(d.id, '2026.01')
      const verified = source('9'.repeat(40), 62)
      await version(d.id, '2026.02', verified)
      const fr = (await payloadCatalogueStore(payload).editions(d.id)).find((e) => e.code === 'fr')
      assert.ok(fr)
      assert.deepEqual(fr.source, verified)
      assert.deepEqual(
        fr.versions.map((v) => [v.version, v.source]),
        [
          ['2026.02', verified],
          ['2026.01', null],
        ],
      )
      const pending = (await pendingDecks(payload)).find((p) => p.id === d.id)
      assert.deepEqual(pending?.editions[0]?.source, verified)
    },
  )

  await check('deleting an account removes its publish sessions', async () => {
    const leaving = await deck('acct')
    const staying = await deck('acct-stay')
    const mine = session(leaving.id, `acct-${u}`)
    const theirs = session(staying.id, `acct-stay-${u}`)
    await sessions.create(mine)
    await sessions.create(theirs)
    await payload.delete({ collection: 'customers', id: leaving.owner, overrideAccess: true })
    assert.equal(
      (await rows(sql`SELECT 1 FROM deck_publish_sessions WHERE deck_id = ${leaving.id}`)).length,
      0,
    )
    assert.ok(await sessions.byTokenHash(theirs.tokenHash, minutes(1)))
  })

  await check(
    'nobody reads or writes the sessions through Payload but administrators',
    async () => {
      const d = await deck('access')
      await sessions.create(session(d.id, `access-${u}`))
      const visitor = { ...(await customer('tp-visitor')), collection: 'customers' as const }
      const read = await payload
        .find({
          collection: 'deck-publish-sessions',
          user: visitor,
          overrideAccess: false,
          limit: 1,
        })
        .then((found) => found.docs.length)
        .catch(() => 0)
      assert.equal(read, 0)
      await assert.rejects(
        payload.create({
          collection: 'deck-publish-sessions',
          user: visitor,
          overrideAccess: false,
          data: {
            deck: d.id,
            tokenHash: 'x',
            jti: `forged-${u}`,
            expiresAt: minutes(60).toISOString(),
            source: source('a'.repeat(40)),
          },
        }),
      )
    },
  )

  if (failures.length > 0)
    throw new Error(
      `Publication vérifiée (stockage) : ${failures.length} échec(s) : ${failures.join(' | ')}`,
    )
  console.log('Trusted publishing storage: links, sessions, provenance passed.')
} finally {
  await closeAuth()
  await payload.destroy()
}
