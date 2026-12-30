import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { fakeGitHub } from '../src/modules/decks/adapters/github/fake'
import { payloadGithubLinksStore } from '../src/modules/decks/adapters/payload/github-links-store'
import { payloadDecksStore } from '../src/modules/decks/adapters/payload/store'
import { githubLinksUseCases } from '../src/modules/decks/application/github-links'
import { removeGithubLinksOfCustomer } from '../src/modules/decks/adapters/payload/github-links-store'
import { chooseHandle, createDeck } from '../src/modules/decks/server'
import { closeAuth } from '../src/modules/accounts/server'

// « Recevoir les corrections » on the real database: a deck's link (one per deck, replaced when
// linked again), the linking states (hash only, single use under concurrency, 10 minutes, bound to
// their customer), the pick that waits on the state row, the foreign keys (a deck's link and states
// go with it) and the collections that nobody writes through Payload's API.
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const payload = await getPayload({ config })
const db = payload.db.drizzle
const rows = async (query: ReturnType<typeof sql>) =>
  ((await db.execute(query)) as { rows: Record<string, unknown>[] }).rows
const u = randomUUID().slice(0, 6)
const failures: string[] = []
const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
const store = payloadGithubLinksStore(payload, {
  token: () => randomBytes(32).toString('base64url'),
  hash: sha256,
})
const T0 = new Date('2026-12-28T10:00:00Z')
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

/** A deck of a fresh author. */
async function deck(deckId: string) {
  const owner = await customer(`gh-${deckId}`)
  await chooseHandle(payload, owner.id, `gh-${deckId}-${u}`)
  const created = await createDeck(payload, owner.id, deckId, [`anatomie-${u}`])
  return { id: created.deck.id, owner: owner.id }
}
const linkRows = (deckId: number) =>
  rows(sql`SELECT * FROM deck_github_links WHERE deck_id = ${deckId}`)

try {
  await check(
    'G1: a link round-trips; linking again replaces it and clears the break',
    async () => {
      const d = await deck('g-link')
      assert.equal(await store.forDeck(d.id), null)
      await store.save({
        deck: d.id,
        installation: 4_000_000_001,
        repositoryId: 5_000_000_002,
        owner: 'ada',
        name: 'demo-deck',
        ownerId: 6_000_000_003,
        defaultBranch: 'trunk',
        private: true,
        linkedBy: d.owner,
        at: T0,
      })
      assert.deepEqual(await store.forDeck(d.id), {
        deck: d.id,
        installation: 4_000_000_001,
        repositoryId: 5_000_000_002,
        owner: 'ada',
        name: 'demo-deck',
        ownerId: 6_000_000_003,
        defaultBranch: 'trunk',
        private: true,
        broken: null,
        publishing: true,
        suggestions: false,
        publishBranch: 'trunk',
        publishWorkflow: 'deck.yml',
        lastVerifiedPublishAt: null,
      })
      const [stored] = await linkRows(d.id)
      assert.ok(stored)
      assert.equal(Number(stored['owner_id']), 6_000_000_003)
      assert.equal(stored['default_branch'], 'trunk')
      assert.equal(stored['private'], true)
      // A refresh with details keeps what the answer did not carry, and replaces what it did.
      await store.refreshName(d.id, 'ada', 'demo-deck', { defaultBranch: 'main', private: false })
      assert.deepEqual(
        [await store.forDeck(d.id)].map((one) => [one?.ownerId, one?.defaultBranch, one?.private]),
        [[6_000_000_003, 'main', false]],
      )
      await store.markBroken(d.id, 'uninstalled')
      assert.equal((await store.forDeck(d.id))?.broken, 'uninstalled')
      await store.save({
        deck: d.id,
        installation: 7,
        repositoryId: 8,
        owner: 'ada',
        name: 'other',
        ownerId: 1000,
        defaultBranch: 'main',
        private: false,
        linkedBy: d.owner,
        at: minutes(5),
      })
      assert.equal((await linkRows(d.id)).length, 1)
      assert.deepEqual(await store.forDeck(d.id), {
        deck: d.id,
        installation: 7,
        repositoryId: 8,
        owner: 'ada',
        name: 'other',
        ownerId: 1000,
        defaultBranch: 'main',
        private: false,
        broken: null,
        publishing: true,
        suggestions: false,
        publishBranch: 'main',
        publishWorkflow: 'deck.yml',
        lastVerifiedPublishAt: null,
      })
    },
  )

  await check('G2: one link per deck, whatever is written; rename, linked(), remove', async () => {
    const d = await deck('g-unique')
    const other = await deck('g-other')
    await store.save({
      deck: d.id,
      installation: 1,
      repositoryId: 2,
      owner: 'ada',
      name: 'a',
      ownerId: 1000,
      defaultBranch: 'main',
      private: false,
      linkedBy: d.owner,
      at: T0,
    })
    await assert.rejects(
      db.execute(
        sql`INSERT INTO deck_github_links (deck_id, installation, repository_id, owner, name, linked_at)
          VALUES (${d.id}, 1, 2, 'ada', 'a', now())`,
      ),
    )
    await store.refreshName(d.id, 'ada', 'renamed')
    assert.equal((await store.forDeck(d.id))?.name, 'renamed')
    assert.deepEqual([...(await store.linked([d.id, other.id]))], [d.id])
    assert.deepEqual([...(await store.linked([]))], [])
    await store.remove(d.id)
    assert.equal(await store.forDeck(d.id), null)
    assert.deepEqual([...(await store.linked([d.id, other.id]))], [])
  })

  await check(
    'G3: a state keeps only its hash, and is used once, by its customer, within 10 minutes',
    async () => {
      const d = await deck('g-state')
      const stranger = await customer('gh-stranger')
      const token = await store.newState(d.owner, d.id, T0)
      assert.match(token, /^[A-Za-z0-9_-]{43}$/)
      const stored = await rows(sql`SELECT * FROM github_link_states WHERE deck_id = ${d.id}`)
      assert.equal(stored.length, 1)
      assert.equal(stored[0]?.['token_hash'], sha256(token))
      assert.ok(!JSON.stringify(stored).includes(token), 'the token itself is stored nowhere')
      assert.equal(await store.takeState(token, stranger.id, minutes(1)), null)
      assert.equal(
        await store.takeState(randomBytes(32).toString('base64url'), d.owner, minutes(1)),
        null,
      )
      assert.equal(await store.takeState(token, d.owner, minutes(1)), d.id)
      assert.equal(await store.takeState(token, d.owner, minutes(2)), null)
      const late = await store.newState(d.owner, d.id, T0)
      assert.equal(await store.takeState(late, d.owner, minutes(10)), null)
      const justIn = await store.newState(d.owner, d.id, T0)
      assert.equal(
        await store.takeState(justIn, d.owner, new Date(minutes(10).getTime() - 1)),
        d.id,
      )
    },
  )

  await check('G4: two simultaneous callbacks: exactly one uses the state', async () => {
    const d = await deck('g-race')
    const token = await store.newState(d.owner, d.id, T0)
    const answers = await Promise.all(
      Array.from({ length: 6 }, () => store.takeState(token, d.owner, minutes(1))),
    )
    assert.equal(answers.filter((answer) => answer === d.id).length, 1)
  })

  await check(
    'G5: the pick waits on the state row (list kept server-side), once, and links',
    async () => {
      const d = await deck('g-pick')
      const stranger = await customer('gh-pick-stranger')
      const github = fakeGitHub()
      github.set({
        repositories: {
          ok: true,
          repositories: [
            {
              id: 11,
              owner: 'ada',
              name: 'capitales',
              admin: true,
              ownerId: 1000,
              defaultBranch: 'main',
              private: false,
              installation: 99,
            },
            {
              id: 12,
              owner: 'ada',
              name: 'lecture',
              admin: false,
              ownerId: 1000,
              defaultBranch: 'main',
              private: false,
              installation: 99,
            },
            {
              id: 13,
              owner: 'ada',
              name: 'verbes',
              admin: true,
              ownerId: 1000,
              defaultBranch: 'main',
              private: false,
              installation: 99,
            },
          ],
        },
      })
      const decks = payloadDecksStore(payload)
      let now = T0
      const links = githubLinksUseCases({
        store,
        github,
        owner: async (id) => {
          const found = await decks.deckById(id)
          return found ? ((await decks.authorById(found.authorId))?.customerId ?? null) : null
        },
        now: () => now,
      })
      const state = (await links.start(d.owner, d.id)).split('state=')[1] ?? ''
      const result = await links.callback(d.owner, { code: 'c', installation: 99, state })
      assert.ok('pick' in result)
      assert.deepEqual(
        result.pick.repositories.map((one) => one.name),
        ['capitales', 'verbes'],
      )
      assert.equal(await store.forDeck(d.id), null)
      const [row] = await rows(
        sql`SELECT repositories, used_at, picked_at FROM github_link_states WHERE deck_id = ${d.id}`,
      )
      assert.deepEqual(row?.['repositories'], [
        {
          id: 11,
          owner: 'ada',
          name: 'capitales',
          ownerId: 1000,
          defaultBranch: 'main',
          private: false,
          installation: 99,
        },
        {
          id: 13,
          owner: 'ada',
          name: 'verbes',
          ownerId: 1000,
          defaultBranch: 'main',
          private: false,
          installation: 99,
        },
      ])
      assert.ok(row['used_at'])
      assert.equal(row['picked_at'], null)
      assert.equal(await links.pending(stranger.id, state), null)
      assert.equal((await links.pending(d.owner, state))?.repositories.length, 2)
      assert.deepEqual(await links.pick(d.owner, d.id, 12, state), { error: 'repository' })
      // The refused pick used the state up: the author starts again.
      assert.deepEqual(await links.pick(d.owner, d.id, 13, state), { error: 'state' })
      const again = (await links.start(d.owner, d.id)).split('state=')[1] ?? ''
      await links.callback(d.owner, { code: 'c', installation: 99, state: again })
      now = minutes(1)
      const picked = await links.pick(d.owner, d.id, 13, again)
      assert.ok('linked' in picked)
      assert.deepEqual(await store.forDeck(d.id), {
        deck: d.id,
        installation: 99,
        repositoryId: 13,
        owner: 'ada',
        name: 'verbes',
        ownerId: 1000,
        defaultBranch: 'main',
        private: false,
        broken: null,
        publishing: true,
        suggestions: false,
        publishBranch: 'main',
        publishWorkflow: 'deck.yml',
        lastVerifiedPublishAt: null,
      })
      assert.deepEqual(await links.pick(d.owner, d.id, 11, again), { error: 'state' })
      // An expired pick links nothing.
      const late = (await links.start(d.owner, d.id)).split('state=')[1] ?? ''
      await links.callback(d.owner, { code: 'c', installation: 99, state: late })
      now = minutes(30)
      assert.deepEqual(await links.pick(d.owner, d.id, 11, late), { error: 'state' })
      assert.equal((await store.forDeck(d.id))?.repositoryId, 13)
    },
  )

  await check(
    'G6: a deck’s link and states go with it; the link outlives the account that made it',
    async () => {
      const d = await deck('g-cascade')
      const maker = await customer('gh-maker')
      await store.save({
        deck: d.id,
        installation: 1,
        repositoryId: 2,
        owner: 'ada',
        name: 'a',
        ownerId: 1000,
        defaultBranch: 'main',
        private: false,
        linkedBy: maker.id,
        at: T0,
      })
      await store.newState(d.owner, d.id, T0)
      const rule = async (table: string, column: string) =>
        (
          await rows(
            sql`SELECT rc.delete_rule FROM information_schema.referential_constraints rc
            JOIN information_schema.key_column_usage k ON k.constraint_name = rc.constraint_name
            WHERE k.table_name = ${table} AND k.column_name = ${column}`,
          )
        )[0]?.['delete_rule']
      assert.equal(await rule('deck_github_links', 'deck_id'), 'CASCADE')
      assert.equal(await rule('deck_github_links', 'linked_by_id'), 'SET NULL')
      assert.equal(await rule('github_link_states', 'deck_id'), 'CASCADE')
      assert.equal(await rule('github_link_states', 'customer_id'), 'CASCADE')
      await db.execute(sql`DELETE FROM customers WHERE id = ${maker.id}`)
      const [kept] = await linkRows(d.id)
      assert.ok(kept)
      assert.equal(kept['linked_by_id'], null)
      await db.execute(sql`DELETE FROM decks WHERE id = ${d.id}`)
      assert.equal((await linkRows(d.id)).length, 0)
      assert.equal(
        (await rows(sql`SELECT 1 FROM github_link_states WHERE deck_id = ${d.id}`)).length,
        0,
      )
    },
  )

  await check(
    'G7: nobody writes the collections through Payload; only administrators read them',
    async () => {
      const d = await deck('g-access')
      const visitor = { ...(await customer('gh-visitor')), collection: 'customers' as const }
      await store.save({
        deck: d.id,
        installation: 1,
        repositoryId: 2,
        owner: 'ada',
        name: 'a',
        ownerId: 1000,
        defaultBranch: 'main',
        private: false,
        linkedBy: d.owner,
        at: T0,
      })
      for (const collection of ['deck-github-links', 'github-link-states'] as const) {
        const read = await payload
          .find({ collection, user: visitor, overrideAccess: false, limit: 1 })
          .then((found) => found.docs.length)
          .catch(() => 0)
        assert.equal(read, 0, `${collection}: visitors read nothing`)
        const anonymous = await payload
          .find({ collection, overrideAccess: false, limit: 1 })
          .then((found) => found.docs.length)
          .catch(() => 0)
        assert.equal(anonymous, 0, `${collection}: nobody reads nothing`)
      }
      await assert.rejects(
        payload.create({
          collection: 'deck-github-links',
          user: visitor,
          overrideAccess: false,
          data: {
            deck: d.id,
            installation: 1,
            repositoryId: 2,
            owner: 'x',
            name: 'y',
            ownerId: 1,
            defaultBranch: 'main',
            publishBranch: 'main',
            publishWorkflow: 'deck.yml',
            linkedAt: T0.toISOString(),
          },
        }),
      )
      const [row] = await linkRows(d.id)
      assert.equal(row?.['owner'], 'ada')
    },
  )

  await check(
    'G8: deleting the account deletes the links of its decks (not the others)',
    async () => {
      const mine = await deck('g-acct-a')
      const mine2 = await deck('g-acct-b')
      const other = await deck('g-acct-c')
      // `deck()` gives each deck its own author: link two decks of one account by hand.
      await db.execute(
        sql`UPDATE decks SET author_id = (SELECT author_id FROM decks WHERE id = ${mine.id}) WHERE id = ${mine2.id}`,
      )
      for (const d of [mine, mine2, other])
        await store.save({
          deck: d.id,
          installation: 1,
          repositoryId: 2,
          owner: 'ada',
          name: 'a',
          ownerId: 1000,
          defaultBranch: 'main',
          private: false,
          linkedBy: d.owner,
          at: T0,
        })
      assert.equal(await removeGithubLinksOfCustomer(payload, mine.owner), 2)
      assert.equal(await store.forDeck(mine.id), null)
      assert.equal(await store.forDeck(mine2.id), null)
      assert.ok(await store.forDeck(other.id))
    },
  )

  if (failures.length > 0)
    throw new Error(
      `Liens GitHub des decks : ${failures.length} échec(s) : ${failures.join(' | ')}`,
    )
  console.log('GitHub links: link, states, pick, cascade, access passed.')
} finally {
  await closeAuth()
  await payload.destroy()
}
