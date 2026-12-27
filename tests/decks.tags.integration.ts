import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { rewriteTagDecks, tags } from '../src/modules/decks/composition'
import { payloadTagsStore } from '../src/modules/decks/adapters/payload/tags-store'
import { approveDeck, chooseHandle, createDeck, DecksError } from '../src/modules/decks/server'
import { closeAuth } from '../src/modules/accounts/server'
import { dropSettledProposals } from '../src/migrations/20261229_000100_tag_proposals_settled'

// Tags on the real store: one shown row per (deck, tag) under concurrent third proposals, the cap of
// 10 held by simultaneous accepts, a merge under existing rows (its rows moved by the rewrite job), a
// ban, and the account deletion.
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const payload = await getPayload({ config })
const customer = (email: string) =>
  payload.create({ collection: 'customers', data: { authUserId: randomUUID(), email } })
const code = async (promise: Promise<unknown>) => {
  try {
    await promise
  } catch (error) {
    if (error instanceof DecksError) return error.code
    throw error
  }
  return 'ok'
}
let followers: Awaited<ReturnType<typeof customer>>[] = []
const fid = (n: number): number => {
  const found = followers[n]
  if (!found) throw new Error(`no follower ${n}`)
  return found.id
}
const must = <T>(value: T | null | undefined): T => {
  if (value === null || value === undefined) throw new Error('missing')
  return value
}
const unique = randomUUID().slice(0, 6)
const slugOf = (name: string) => `${name}-${unique}`
try {
  const api = tags(payload)
  const store = payloadTagsStore(payload)
  const author = await customer(`tags-author-${unique}@example.test`)
  const handle = `etiq-${unique}`
  await chooseHandle(payload, author.id, handle)
  const labels = [slugOf('verbes'), slugOf('espagnol')]
  const { deck } = await createDeck(payload, author.id, 'verbes', labels)
  const shown = async (id = deck.id) =>
    (await store.shownTags(id)).map((one) => `${one.tag.slug}:${one.source}`).sort()
  assert.deepEqual(await shown(), [`${labels[1]}:author`, `${labels[0]}:author`].sort())
  assert.equal(await code(createDeck(payload, author.id, 'vide', [])), 'invalid_tags')
  assert.equal(
    (await payload.count({ collection: 'decks', overrideAccess: true })).totalDocs >= 1,
    true,
  )

  // Followers: a proposal needs an approved deck and a follow.
  const edition = await payload.create({
    collection: 'editions',
    data: { deck: deck.id, code: 'fr' },
  })
  followers = await Promise.all(
    Array.from({ length: 6 }, (_, n) => customer(`tags-follower-${n}-${unique}@example.test`)),
  )
  for (const follower of followers)
    await payload.create({
      collection: 'follows',
      data: { customer: follower.id, edition: edition.id },
      overrideAccess: true,
    })
  const outsider = await customer(`tags-outsider-${unique}@example.test`)
  const at = (customerId: number, label: string) => api.propose(customerId, handle, 'verbes', label)
  assert.equal(await code(at(fid(0), 'idiome')), 'not_found', 'pending deck')
  await approveDeck(payload, deck.id)
  assert.equal(await code(at(outsider.id, 'idiome')), 'not_following')
  assert.equal(await code(at(author.id, 'idiome')), 'own_deck')

  // Six simultaneous proposers of one tag: it shows once, its proposals are gone.
  const idiom = slugOf('idiome')
  const results = await Promise.all(followers.map((f) => at(f.id, idiom)))
  assert.ok(results.includes('shown'))
  assert.deepEqual(
    (await shown()).filter((row) => row.startsWith(idiom)),
    [`${idiom}:community`],
  )
  assert.equal((await store.proposalsOf(deck.id)).length, 0)
  assert.equal(await at(fid(0), idiom), 'shown')
  // The store itself refuses a proposal for a tag the deck shows (the race behind the six above).
  const idiomTag = must(await store.resolve(idiom as never))
  assert.equal(await store.propose(deck.id, idiomTag.id, fid(1)), 'shown')
  assert.equal((await store.proposalsOf(deck.id)).length, 0)

  // The cap: four more community tags, then simultaneous accepts fight for the last places.
  const rest = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta'].map(slugOf)
  for (const label of rest) await store.ensure(label as never, label)
  const free = 10 - (await shown()).length
  assert.equal(free, 7)
  for (const customerId of [fid(0), fid(1)])
    for (const label of rest.slice(0, 3)) await at(customerId, label)
  for (const label of rest.slice(3)) await at(fid(2), label)
  await Promise.all(rest.map((label) => api.accept(author.id, 'verbes', label)))
  assert.equal((await shown()).length, 9, 'six accepted of seven free places')
  // One place left, four simultaneous takers: the cap holds.
  const outcomes = await Promise.all(
    ['p1', 'p2', 'p3', 'p4'].map(async (name) => {
      const tag = await store.ensure(slugOf(name) as never, name)
      return store.addCommunityTag(deck.id, tag.id, 10)
    }),
  )
  assert.equal(outcomes.filter(Boolean).length, 1, 'one place left, taken once')
  assert.equal((await shown()).length, 10)
  for (const n of [3, 4]) assert.equal(await at(fid(n), slugOf('attente')), 'pending')
  assert.equal(await code(api.accept(author.id, 'verbes', slugOf('attente'))), 'tags_full')
  await api.remove(author.id, 'verbes', slugOf('alpha'), { block: true })
  assert.ok(
    (await store.proposers(
      deck.id,
      (await store.ensure(slugOf('attente') as never, 'attente')).id,
    )) <= 2,
  )
  assert.equal(await code(at(fid(3), slugOf('alpha'))), 'tag_blocked')

  // Merge into a tag a deck already shows, with proposals and blocks on both sides.
  const { deck: other } = await createDeck(payload, author.id, 'autre', [
    slugOf('verbes'),
    slugOf('verbs'),
  ])
  const verbs = must(await store.resolve(slugOf('verbs') as never))
  const verbes = must(await store.resolve(slugOf('verbes') as never))
  await store.propose(deck.id, verbs.id, fid(0))
  await store.propose(deck.id, verbs.id, fid(1))
  await store.block(deck.id, verbs.id)
  // A proposal for a tag the deck already shows: the store refuses one now, but the race fixed
  // with it (a proposal written after the 3rd proposer dropped the others) left such rows, and a
  // merge still has to carry them.
  assert.equal(await store.propose(other.id, verbs.id, fid(2)), 'shown')
  await payload.db.drizzle.execute(
    sql`INSERT INTO tag_proposals (deck_id, tag_id, customer_id) VALUES (${other.id}, ${verbs.id}, ${fid(2)})`,
  )
  const merges = await Promise.all([
    code(api.merge(true, slugOf('verbs'), slugOf('verbes'))),
    code(api.merge(true, slugOf('verbs'), slugOf('verbes'))),
  ])
  assert.ok(merges.includes('ok'), merges.join())
  // The decision is recorded at once; the queued job moves the rows (run here).
  await rewriteTagDecks(payload, verbs.id)
  assert.deepEqual(await shown(other.id), [`${verbes.slug}:author`])
  assert.equal(
    (await store.resolve(slugOf('verbs') as never))?.id,
    verbes.id,
    'resolves to the target',
  )
  assert.equal(await store.isBlocked(deck.id, verbes.id), true)
  assert.deepEqual(
    (await store.proposalsOf(other.id)).map((p) => [p.tag.id, p.proposers]),
    [],
    'the deck shows the target: the proposal is dropped, not moved',
  )
  assert.equal(await code(api.merge(true, slugOf('verbes'), slugOf('verbes'))), 'invalid_tags')
  assert.equal(await code(api.merge(false, slugOf('verbes'), slugOf('espagnol'))), 'forbidden')

  // Ban: gone from every deck, cannot be added or proposed.
  await api.ban(true, slugOf('espagnol'))
  await rewriteTagDecks(payload, must(await store.own(slugOf('espagnol') as never)).id)
  assert.ok(!(await shown()).some((row) => row.startsWith(slugOf('espagnol'))))
  assert.equal(await code(at(fid(4), slugOf('espagnol'))), 'tag_banned')
  assert.equal(
    await code(api.setAuthorTags(author.id, 'verbes', [slugOf('espagnol')])),
    'tag_banned',
  )
  assert.deepEqual(
    (await api.suggest(slugOf('esp').slice(0, 5))).map((t) => t.slug),
    [],
  )

  // The author's own edit, then the account deletion: proposals go, the tags stay.
  await api.setAuthorTags(author.id, 'autre', [slugOf('verbes'), slugOf('nouveau')])
  assert.deepEqual(
    await shown(other.id),
    [`${verbes.slug}:author`, `${slugOf('nouveau')}:author`].sort(),
  )
  await store.propose(other.id, (await store.ensure(slugOf('mine') as never, 'mine')).id, fid(5))
  await payload.delete({ collection: 'customers', id: fid(5) })
  assert.equal(
    (await store.proposalsOf(other.id)).some((p) => p.tag.slug === slugOf('mine')),
    false,
  )
  // An author's edit racing a third proposal: the deck never shows more than 10 tags.
  for (let round = 0; round < 4; round++) {
    const name = `course-${round}`
    const { deck: raced } = await createDeck(
      payload,
      author.id,
      name,
      ['aa', 'bb', 'cc'].map((l) => `${l}-${round}-${unique}`),
    )
    await approveDeck(payload, raced.id)
    const racedEdition = await payload.create({
      collection: 'editions',
      data: { deck: raced.id, code: 'fr' },
    })
    for (const follower of followers.slice(0, 3))
      await payload.create({
        collection: 'follows',
        data: { customer: follower.id, edition: racedEdition.id },
        overrideAccess: true,
      })
    for (let n = 0; n < 6; n++) {
      const tag = await store.ensure(`r${round}-${n}-${unique}` as never, `r${round} ${n}`)
      await store.addCommunityTag(raced.id, tag.id, 10)
    }
    const target = `cible-${round}-${unique}`
    await api.propose(fid(0), handle, name, target)
    await api.propose(fid(1), handle, name, target)
    await Promise.all([
      api.propose(fid(2), handle, name, target),
      code(
        api.setAuthorTags(
          author.id,
          name,
          ['aa', 'bb', 'cc', 'dd'].map((l) => `${l}-${round}-${unique}`),
        ),
      ),
    ])
    const rows = await store.shownTags(raced.id)
    assert.ok(rows.length <= 10, `round ${round}: ${rows.length} tags`)
    assert.ok(rows.filter((one) => one.source === 'author').length >= 1)
  }
  // A tag the author was never proposed cannot be « accepted » into the community tags.
  await store.ensure(slugOf('arbitraire') as never, 'arbitraire')
  assert.equal(await code(api.accept(author.id, 'verbes', slugOf('arbitraire'))), 'not_found')
  // The administration's edit form: setting « Fusionnée dans » or « Bannie le » runs the merge or
  // the ban (the decks move, the catalogue follows); a merge is never undone, a slug never renamed.
  {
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
    const { deck: target } = await createDeck(payload, author.id, 'admin-edit', [
      slugOf('doublon'),
      slugOf('garde'),
    ])
    const from = must(await store.resolve(slugOf('doublon') as never))
    const into = must(await store.ensure(slugOf('canonique') as never, 'Canonique'))
    await edit(from.id, { mergedInto: into.id })
    assert.equal((await store.resolve(slugOf('doublon') as never))?.id, into.id)
    assert.deepEqual(
      await shown(target.id),
      [`${slugOf('canonique')}:author`, `${slugOf('garde')}:author`].sort(),
    )
    const refused = async (work: Promise<unknown>) => {
      try {
        await work
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
      return 'ok'
    }
    assert.match(await refused(edit(from.id, { mergedInto: null })), /fusion/i)
    assert.match(await refused(edit(into.id, { mergedInto: into.id })), /fusion/i)
    assert.match(await refused(edit(into.id, { slug: 'autre-nom' })), /identifiant/i)
    // The ban: gone from the deck, and the date the administrator chose is kept.
    const garde = must(await store.resolve(slugOf('garde') as never))
    await edit(garde.id, { bannedAt: '2026-12-26T10:00:00.000Z' })
    assert.deepEqual(await shown(target.id), [`${slugOf('canonique')}:author`])
    assert.ok((await store.resolve(slugOf('garde') as never))?.bannedAt)
    // A tag created in the administration needs a slug as the site writes it.
    assert.match(
      await refused(
        payload.create({
          collection: 'tags',
          data: { slug: 'Pas Un Slug', label: 'x' },
          user: admin,
          overrideAccess: false,
        }),
      ),
      /identifiant/i,
    )
  }
  // The migration that clears the proposals left by the race: those for a tag the deck shows or
  // blocks go, a pending one stays, and a second run finds nothing.
  const someShown = must((await store.shownTags(deck.id))[0]).tag
  assert.equal(await store.isBlocked(deck.id, verbes.id), true)
  for (const [tag, customerId] of [
    [someShown.id, fid(2)],
    [verbes.id, fid(3)],
  ] as const)
    await payload.db.drizzle.execute(
      sql`INSERT INTO tag_proposals (deck_id, tag_id, customer_id) VALUES (${deck.id}, ${tag}, ${customerId}) ON CONFLICT DO NOTHING`,
    )
  const valid = await store.ensure(slugOf('valable') as never, 'valable')
  assert.equal(await store.propose(deck.id, valid.id, fid(4)), 'proposed')
  await dropSettledProposals(payload.db.drizzle)
  const left = (await store.proposalsOf(deck.id)).map((p) => p.tag.id)
  assert.ok(left.includes(valid.id), 'a pending proposal stays')
  assert.ok(!left.includes(someShown.id) && !left.includes(verbes.id), 'settled ones go')
  // Idempotent: a second run leaves the deck's proposals as they are (it deletes across all decks,
  // so its count is not checked here: another run of this file may share the database).
  await dropSettledProposals(payload.db.drizzle)
  assert.deepEqual(
    (await store.proposalsOf(deck.id)).map((p) => p.tag.id),
    left,
    'idempotent',
  )
  console.log('Tags: concurrency, cap, merge, ban, deletion and the admin edit passed.')
} finally {
  await closeAuth()
  await payload.destroy()
}
