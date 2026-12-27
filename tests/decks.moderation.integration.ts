import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { catalogueMaintenance, tags } from '../src/modules/decks/composition'
import { payloadTagsStore } from '../src/modules/decks/adapters/payload/tags-store'
import { approveDeck, chooseHandle, createDeck, DecksError } from '../src/modules/decks/server'
import { closeAuth } from '../src/modules/accounts/server'

// The administrators' moderation of tags on the real database: a merge or a ban acts on the tag's
// own row and is recorded at once, its decks rewritten by the queued job (resumable, idempotent);
// banning a merged alias leaves its target alone; one tag comes off one deck from the
// administration; a tag is never deleted; the suggestions and the collection's REST read keep the
// banned and the only-proposed words private.
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const payload = await getPayload({ config })
const db = payload.db.drizzle
const rows = async (query: ReturnType<typeof sql>) =>
  ((await db.execute(query)) as { rows: Record<string, unknown>[] }).rows
const u = randomUUID().slice(0, 6)
const slug = (name: string) => `${name}-${u}`
const store = payloadTagsStore(payload)
const failures: string[] = []

/** Runs one case; a failure is reported and the next case still runs (all listed at the end). */
async function check(name: string, work: () => Promise<void>) {
  try {
    await work()
    console.log(`  ✔ ${name}`)
  } catch (error) {
    failures.push(name)
    // One line per failure (the runner shows only the end of a failed script's output).
    const message = error instanceof Error ? error.message.split('\n').slice(0, 8).join(' ') : ''
    const line =
      error instanceof Error
        ? error.stack?.split('\n').find((l) => l.includes('moderation.integration'))
        : ''
    console.log(`  ✖ ${name}: ${message || String(error)} ${line?.trim() ?? ''}`)
  }
}

const code = async (promise: Promise<unknown>) => {
  try {
    await promise
  } catch (error) {
    if (error instanceof DecksError) return error.code
    return error instanceof Error ? error.message : String(error)
  }
  return 'ok'
}

const customer = (label: string) =>
  payload.create({
    collection: 'customers',
    data: {
      authUserId: randomUUID(),
      email: `${label}-${u}-${randomUUID().slice(0, 4)}@example.test`,
    },
  })

/**
 * An approved deck with one published edition, and its catalogue row: each of its own author (an
 * author has at most 10 decks), returned as `owner`.
 */
async function publishedDeck(deckId: string, labels: string[]) {
  const owner = await customer(`mod-${deckId}`)
  await chooseHandle(payload, owner.id, `mod-${deckId}-${u}`)
  const { deck } = await createDeck(payload, owner.id, deckId, labels)
  const edition = await payload.create({
    collection: 'editions',
    data: { deck: deck.id, code: 'fr' },
  })
  const version = await payload.create({
    collection: 'versions',
    data: {
      edition: edition.id,
      version: 'v1',
      receivedAt: new Date('2026-12-01T00:00:00Z').toISOString(),
      summary: { name: `Deck ${deckId}`, languages: ['fr'], notes: 2, size: 100 },
      files: { 'deck.json': { sha256: 'a'.repeat(64), size: 10 } },
      deckJsonSha256: 'a'.repeat(64),
    },
  })
  await payload.update({
    collection: 'editions',
    id: edition.id,
    data: { latestVersion: version.id },
  })
  await approveDeck(payload, deck.id)
  return { id: deck.id, edition: edition.id, owner: owner.id }
}

const shown = async (deck: number): Promise<string[]> =>
  (await store.shownTags(deck)).map((one) => String(one.tag.slug)).sort()
const rowTags = async (deck: number) =>
  (
    await rows(
      sql`SELECT t.slug FROM deck_tags dt JOIN tags t ON t.id = dt.tag_id WHERE dt.deck_id = ${deck}`,
    )
  )
    .map((row) => String(row['slug']))
    .sort()
const entryTags = async (deck: number) => {
  const [row] = await rows(sql`SELECT tags FROM catalogue_entries WHERE deck = ${deck}`)
  return Array.isArray(row?.['tags']) ? (row['tags'] as string[]).slice().sort() : null
}
/** The tag row of that slug itself (never its merge target). */
const ownRow = async (name: string) => {
  const [row] = await rows(sql`SELECT id, banned_at FROM tags WHERE slug = ${name}`)
  assert.ok(row, name)
  return { id: Number(row['id']), bannedAt: row['banned_at'] ?? null }
}
const tagId = async (name: string) => (await ownRow(name)).id
/** The queued rewrite jobs of the tag, not yet run. */
const queuedFor = async (tag: number) =>
  rows(
    sql`SELECT id FROM payload_jobs WHERE task_slug::text = 'decks-tag-rewrite' AND (input->>'tag')::int = ${tag} AND completed_at IS NULL`,
  )
/** Runs the tag's queued rewrite jobs through Payload, as the decks queue does. */
const runJobs = async (tag: number) => {
  const jobs = await queuedFor(tag)
  assert.ok(jobs.length >= 1, `a rewrite job is queued for tag ${tag}`)
  for (const job of jobs) await payload.jobs.runByID({ id: Number(job['id']) })
  assert.equal((await queuedFor(tag)).length, 0, 'the job completed')
}

try {
  const adminDoc = await payload.create({
    collection: 'users',
    data: {
      email: `admin-${randomBytes(4).toString('hex')}@example.test`,
      name: 'Admin',
      role: 'admin',
      password: `Pw-${randomUUID()}`,
    },
  })
  const admin = { ...adminDoc, collection: 'users' as const }
  const edit = (id: number, data: Record<string, unknown>) =>
    payload.update({ collection: 'tags', id, data, user: admin, overrideAccess: false })
  const author = await customer('mod-author')
  await chooseHandle(payload, author.id, `mod-${u}`)
  const reader = await customer('mod-reader')
  const readerUser = { ...reader, collection: 'customers' as const }

  await check(
    'C1: banning a merged alias leaves its target and the target’s decks alone',
    async () => {
      const a = await publishedDeck('alias-a', [slug('japanese'), slug('grammaire')])
      const b = await publishedDeck('alias-b', [slug('jap'), slug('kana')])
      const jap = await tagId(slug('jap'))
      const japanese = await tagId(slug('japanese'))
      await edit(jap, { mergedInto: japanese })
      await runJobs(jap)
      assert.deepEqual(await shown(b.id), [slug('japanese'), slug('kana')].sort())
      // The alias banned (a slur): only the word is.
      await edit(jap, { bannedAt: '2026-12-26T10:00:00.000Z' })
      await runJobs(jap)
      assert.deepEqual(await shown(a.id), [slug('grammaire'), slug('japanese')].sort())
      assert.deepEqual(await shown(b.id), [slug('japanese'), slug('kana')].sort())
      assert.deepEqual(await entryTags(b.id), [slug('japanese'), slug('kana')].sort())
      assert.equal((await ownRow(slug('japanese'))).bannedAt, null)
      assert.ok((await store.resolve(slug('jap') as never))?.bannedAt, 'the alias word is banned')
      assert.equal(
        await code(tags(payload).setAuthorTags(a.owner, 'alias-a', [slug('jap')])),
        'tag_banned',
      )
      // Unbanned: the word is usable again (as the target), and nothing else moves.
      await edit(jap, { bannedAt: null })
      assert.deepEqual(await shown(a.id), [slug('grammaire'), slug('japanese')].sort())
      assert.deepEqual(await rowTags(b.id), [slug('japanese'), slug('kana')].sort())
      const back = await store.resolve(slug('jap') as never)
      assert.ok(back)
      assert.equal(back.slug, slug('japanese'))
      assert.equal(back.bannedAt, null)
    },
  )

  await check(
    'C1: the administration cannot merge into a merged tag (no silent resolution)',
    async () => {
      await publishedDeck('chain', [slug('chain-a'), slug('chain-b')])
      const target = await tagId(slug('chain-b'))
      const other = await store.ensure(slug('chain-c') as never, 'chain c')
      await edit(target, { mergedInto: other.id })
      assert.match(
        await code(edit(await tagId(slug('chain-a')), { mergedInto: target })),
        /fusion/i,
      )
    },
  )

  await check(
    'I2: a ban is recorded at once, queued, and its decks rewritten by the job',
    async () => {
      const a = await publishedDeck('ban-a', [slug('spam'), slug('garde-a')])
      const b = await publishedDeck('ban-b', [slug('spam'), slug('garde-b')])
      const spam = await tagId(slug('spam'))
      await edit(spam, { bannedAt: '2026-12-26T10:00:00.000Z' })
      // The request only recorded the decision: the rows are still there, the job is queued…
      assert.deepEqual(await rowTags(a.id), [slug('garde-a'), slug('spam')].sort())
      assert.equal((await queuedFor(spam)).length, 1)
      // …and the deck pages already leave the banned tag out.
      assert.deepEqual(await shown(a.id), [slug('garde-a')])
      // The job, in batches of one deck: two batches, then nothing left.
      const api = tags(payload)
      assert.equal(await api.rewriteBatch(spam, 1), 1)
      assert.deepEqual(await rowTags(a.id), [slug('garde-a')])
      assert.deepEqual(await rowTags(b.id), [slug('garde-b'), slug('spam')].sort())
      await runJobs(spam)
      assert.deepEqual(await rowTags(b.id), [slug('garde-b')])
      assert.deepEqual(await entryTags(a.id), [slug('garde-a')])
      assert.deepEqual(await entryTags(b.id), [slug('garde-b')])
      // Running it again is a no-op.
      assert.equal(await api.rewriteBatch(spam, 500), 0)
    },
  )

  await check(
    'I2: a merge moves the decks in the job; pages show the target meanwhile',
    async () => {
      const a = await publishedDeck('merge-a', [slug('verbs'), slug('verbes')])
      const b = await publishedDeck('merge-b', [slug('verbs'), slug('other')])
      const verbs = await tagId(slug('verbs'))
      const c = await publishedDeck('merge-c', [slug('autre-c')])
      const verbes = await tagId(slug('verbes'))
      // b shows « verbs »: no proposal for it there. c shows neither tag: its proposal moves.
      assert.equal(await store.propose(b.id, verbs, reader.id), 'shown')
      assert.equal(await store.propose(c.id, verbs, reader.id), 'proposed')
      await edit(verbs, { mergedInto: verbes })
      assert.equal((await queuedFor(verbs)).length, 1)
      assert.deepEqual(await rowTags(b.id), [slug('other'), slug('verbs')].sort())
      assert.deepEqual(await shown(a.id), [slug('verbes')])
      assert.deepEqual(await shown(b.id), [slug('other'), slug('verbes')].sort())
      await runJobs(verbs)
      assert.deepEqual(await rowTags(a.id), [slug('verbes')])
      assert.deepEqual(await rowTags(b.id), [slug('other'), slug('verbes')].sort())
      assert.deepEqual(await entryTags(b.id), [slug('other'), slug('verbes')].sort())
      assert.deepEqual(
        (await store.proposalsOf(c.id)).map((p) => p.tag.slug),
        [slug('verbes')],
        'the proposal moved to the target',
      )
      assert.equal(await tags(payload).rewriteBatch(verbs, 500), 0)
    },
  )

  await check('I3: a tag cannot be deleted, not even by an administrator', async () => {
    await publishedDeck('keep', [slug('keep')])
    const keep = await tagId(slug('keep'))
    assert.notEqual(
      await code(
        payload.delete({ collection: 'tags', id: keep, user: admin, overrideAccess: false }),
      ),
      'ok',
    )
    assert.ok(await ownRow(slug('keep')))
  })

  await check(
    'I4: an administrator removes one tag from one deck; a waiting tag takes its place',
    async () => {
      const fills = Array.from({ length: 9 }, (_, n) => slug(`fill${n}`))
      const deck = await publishedDeck('full', [slug('full-author')])
      for (const label of fills) {
        const tag = await store.ensure(label as never, label)
        assert.equal(await store.addCommunityTag(deck.id, tag.id, 10), true)
      }
      const waiting = await store.ensure(slug('waiting') as never, 'waiting')
      for (const label of ['w1', 'w2', 'w3']) {
        const proposer = await customer(`mod-${label}`)
        await store.propose(deck.id, waiting.id, proposer.id)
      }
      const fill0 = await tagId(fills[0] ?? '')
      const [row] = await rows(
        sql`SELECT id FROM deck_tags WHERE deck_id = ${deck.id} AND tag_id = ${fill0}`,
      )
      assert.ok(row)
      // A visitor cannot.
      assert.notEqual(
        await code(
          payload.delete({
            collection: 'deck-tags',
            id: Number(row['id']),
            user: readerUser,
            overrideAccess: false,
          }),
        ),
        'ok',
      )
      await payload.delete({
        collection: 'deck-tags',
        id: Number(row['id']),
        user: admin,
        overrideAccess: false,
      })
      const after = await shown(deck.id)
      assert.ok(!after.includes(fills[0] ?? ''), 'removed from this deck')
      assert.ok(after.includes(slug('waiting')), 'the waiting tag shows in its place')
      assert.equal(after.length, 10)
      assert.deepEqual(await entryTags(deck.id), after)
      // Only from this deck: the tag stays usable elsewhere.
      assert.equal((await ownRow(fills[0] ?? '')).bannedAt, null)
      // Even the author's last tag.
      const lone = await publishedDeck('lone', [slug('lone')])
      const [last] = await rows(sql`SELECT id FROM deck_tags WHERE deck_id = ${lone.id}`)
      await payload.delete({
        collection: 'deck-tags',
        id: Number(last?.['id']),
        user: admin,
        overrideAccess: false,
      })
      assert.deepEqual(await shown(lone.id), [])
      assert.deepEqual(await entryTags(lone.id), [])
    },
  )

  await check(
    'I5: suggestions are words a catalogue deck shows, never only-proposed or banned',
    async () => {
      const deck = await publishedDeck('suggest', [slug('sugshown')])
      const planted = await store.ensure(slug('sugplanted') as never, 'planted')
      await store.propose(deck.id, planted.id, reader.id)
      await catalogueMaintenance(payload).refreshCounters()
      const suggested = (await tags(payload).suggest(`sug`, 20)).map((t) => String(t.slug))
      assert.ok(suggested.includes(slug('sugshown')), suggested.join())
      assert.ok(!suggested.includes(slug('sugplanted')), 'a proposal alone is not suggested')
    },
  )

  await check(
    'I5: the tags collection is read by administrators only (banned words private)',
    async () => {
      await publishedDeck('private', [slug('private-ok'), slug('slur')])
      await edit(await tagId(slug('slur')), { bannedAt: '2026-12-26T10:00:00.000Z' })
      const asReader = await code(
        payload
          .find({
            collection: 'tags',
            where: { slug: { equals: slug('slur') } },
            user: readerUser,
            overrideAccess: false,
          })
          .then((found) => {
            if (found.docs.length > 0) throw new Error('a visitor read a banned tag')
          }),
      )
      assert.notEqual(asReader, 'a visitor read a banned tag')
      const visible = await payload
        .find({ collection: 'tags', user: readerUser, overrideAccess: false, limit: 1 })
        .then((found) => found.docs.length)
        .catch(() => 0)
      assert.equal(visible, 0, 'a visitor reads no tag through Payload')
      const asAdmin = await payload.find({
        collection: 'tags',
        where: { slug: { equals: slug('slur') } },
        user: admin,
        overrideAccess: false,
      })
      assert.equal(asAdmin.docs.length, 1, 'the administration still reads it')
    },
  )

  if (failures.length > 0)
    throw new Error(`Modération des tags : ${failures.length} échec(s) : ${failures.join(' | ')}`)
  console.log(
    'Tags moderation: own-row ban, queued rewrite, admin removal, no delete, private reads passed.',
  )
} finally {
  await closeAuth()
  await payload.destroy()
}
