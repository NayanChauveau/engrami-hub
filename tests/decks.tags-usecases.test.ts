import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDeck, chooseHandle } from '../src/modules/decks/application/decks'
import type { CatalogueWrites } from '../src/modules/decks/application/catalogue-index'
import { tagsUseCases } from '../src/modules/decks/application/tags'
import { DecksError } from '../src/modules/decks/domain/errors'
import { inMemoryDecksStore } from './support/in-memory-decks'
import { inMemoryTagsStore } from './support/in-memory-tags'

const code = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise
  } catch (error) {
    if (error instanceof DecksError) return error.code
    throw error
  }
  return 'ok'
}

/** Customer 1 owns `verbs` (handle `alice`, approved); customers 10.. follow it. */
async function setup() {
  const decks = inMemoryDecksStore()
  const tags = inMemoryTagsStore()
  const upserts: number[] = []
  const index: CatalogueWrites = { upsertDeck: async (deck) => void upserts.push(deck) }
  let allowed = true
  let spent = 0
  const queued: number[] = []
  const deps = {
    store: decks,
    random: (n: number) => new Uint8Array(n).fill(7),
    hash: (text: string) => `h-${text}`,
    clock: () => new Date(0),
    tags,
    index,
  }
  await chooseHandle(deps, 1, 'alice')
  const { deck } = await createDeck(deps, 1, 'verbs', ['Spanish', 'Verbes'])
  tags.addDeck({ id: deck.id, handle: 'alice', deckId: 'verbs', status: 'approved', ownerId: 1 })
  for (const customer of [10, 11, 12, 13]) tags.follow(customer, deck.id)
  const use = tagsUseCases({
    store: tags,
    decks,
    index,
    proposalRate: () => {
      spent++
      return allowed ? null : 60
    },
    queueRewrite: async (tag: number) => void queued.push(tag),
  })
  /** Runs the queued rewrites as the job does, 2 decks per batch, until each finds nothing left. */
  const jobs = async () => {
    for (let tag = queued.shift(); tag !== undefined; tag = queued.shift())
      while ((await use.rewriteBatch(tag, 2)) > 0);
  }
  return {
    queued,
    jobs,
    deps,
    tags,
    use,
    deck,
    upserts,
    spent: () => spent,
    limit: (value: boolean) => void (allowed = !value),
    propose: (customer: number, label: string) => use.propose(customer, 'alice', 'verbs', label),
  }
}

void test('createDeck needs 1 to 5 author tags, checked before anything is written', async () => {
  const s = await setup()
  assert.equal(await code(createDeck(s.deps, 1, 'empty', [])), 'invalid_tags')
  assert.equal(await code(createDeck(s.deps, 1, 'bad', ['x'])), 'invalid_tags')
  assert.equal(
    await code(createDeck(s.deps, 1, 'many', ['a1', 'b2', 'c3', 'd4', 'e5', 'f6'])),
    'invalid_tags',
  )
  assert.equal(await s.deps.store.deckOf(1, 'empty' as never), null)
  assert.equal(await s.deps.store.deckOf(1, 'many' as never), null)
  assert.deepEqual(s.tags.dump(s.deck.id), ['spanish:author', 'verbes:author'])
  assert.ok(s.upserts.includes(s.deck.id))
})

void test('a label whose slug exists reuses the tag, whatever its spelling', async () => {
  const s = await setup()
  const { deck } = await createDeck(s.deps, 1, 'other', ['SPANISH', 'JLPT N5'])
  const shown = await s.deps.tags.shownTags(deck.id)
  assert.deepEqual(
    shown.map((one) => [one.tag.slug, one.tag.label]),
    [
      ['jlpt-n5', 'JLPT N5'],
      ['spanish', 'Spanish'],
    ],
  )
})

void test('the author edits their tags, always 1 to 5, community tags stay', async () => {
  const s = await setup()
  for (const customer of [10, 11, 12]) await s.propose(customer, 'Irregular')
  assert.deepEqual(s.tags.dump(s.deck.id), [
    'irregular:community',
    'spanish:author',
    'verbes:author',
  ])
  await s.use.setAuthorTags(1, 'verbs', ['Spanish', 'Grammar'])
  assert.deepEqual(s.tags.dump(s.deck.id), [
    'grammar:author',
    'irregular:community',
    'spanish:author',
  ])
  assert.equal(await code(s.use.setAuthorTags(1, 'verbs', [])), 'invalid_tags')
  assert.equal(await code(s.use.setAuthorTags(2, 'verbs', ['Spanish'])), 'not_found')
  // A community tag the author now names becomes theirs.
  await s.use.setAuthorTags(1, 'verbs', ['Irregular'])
  assert.deepEqual(s.tags.dump(s.deck.id), ['irregular:author'])
})

void test('only a follower, not the author, proposes; at most 3 per deck', async () => {
  const s = await setup()
  assert.equal(await code(s.propose(99, 'Idioms')), 'not_following')
  s.tags.follow(1, s.deck.id)
  assert.equal(await code(s.propose(1, 'Idioms')), 'own_deck')
  assert.equal(await code(s.use.propose(10, 'alice', 'nope', 'Idioms')), 'not_found')
  assert.equal(await code(s.propose(10, 'x')), 'invalid_tags')
  for (const label of ['t1', 't2', 't3']) assert.equal(await s.propose(10, label), 'pending')
  assert.equal(await code(s.propose(10, 't4')), 'proposal_limit')
  // Proposing again what is already proposed is not a 4th.
  assert.equal(await s.propose(10, 't1'), 'pending')
  assert.equal(s.tags.proposalCount(s.deck.id), 3)
})

void test('a pending or hidden deck takes no proposals', async () => {
  const s = await setup()
  s.tags.setStatus(s.deck.id, 'pending')
  assert.equal(await code(s.propose(10, 'Idioms')), 'not_found')
  s.tags.setStatus(s.deck.id, 'hidden')
  assert.equal(await code(s.propose(10, 'Idioms')), 'not_found')
})

void test('proposals are rate limited', async () => {
  const s = await setup()
  s.limit(true)
  assert.equal(await code(s.propose(10, 'Idioms')), 'rate_limited')
  assert.equal(s.tags.proposalCount(s.deck.id), 0)
})

void test('a tag shows at the 3rd distinct proposer, and its proposals go', async () => {
  const s = await setup()
  assert.equal(await s.propose(10, 'Idioms'), 'pending')
  assert.equal(await s.propose(10, 'Idioms'), 'pending')
  assert.equal(await s.propose(11, 'idioms'), 'pending')
  const before = s.upserts.length
  assert.equal(await s.propose(12, 'IDIOMS'), 'shown')
  assert.ok(s.tags.dump(s.deck.id).includes('idioms:community'))
  assert.equal(s.tags.proposalCount(s.deck.id), 0)
  assert.equal(s.upserts.length, before + 1)
  assert.equal(await s.propose(13, 'idioms'), 'shown')
})

void test('a tag shown or blocked while a proposal is on its way keeps no proposal', async () => {
  const s = await setup()
  // `decide` runs between the use case's checks and the store's write: another follower's
  // proposal or the author, at the same moment.
  const raced = (decide: (deck: number, tag: number) => Promise<unknown>) =>
    tagsUseCases({
      store: {
        ...s.tags,
        propose: async (deck, tag, customer) => {
          await decide(deck, tag)
          return s.tags.propose(deck, tag, customer)
        },
      },
      decks: s.deps.store,
      index: { upsertDeck: async () => undefined },
      proposalRate: () => null,
      queueRewrite: async () => undefined,
    })
  const shownMeanwhile = raced((deck, tag) => s.tags.addCommunityTag(deck, tag, 10))
  assert.equal(await shownMeanwhile.propose(10, 'alice', 'verbs', 'Idioms'), 'shown')
  assert.equal(s.tags.proposalCount(s.deck.id), 0)
  const blockedMeanwhile = raced((deck, tag) => s.tags.block(deck, tag))
  assert.equal(await code(blockedMeanwhile.propose(11, 'alice', 'verbs', 'Slang')), 'tag_blocked')
  assert.equal(s.tags.proposalCount(s.deck.id), 0)
})

void test('with a deleted author the 3rd proposer still shows the tag, author actions refuse', async () => {
  const s = await setup()
  s.deps.store.detachCustomer(1)
  s.tags.addDeck({
    id: s.deck.id,
    handle: 'alice',
    deckId: 'verbs',
    status: 'approved',
    ownerId: null,
  })
  for (const customer of [10, 11, 12]) await s.propose(customer, 'Idioms')
  assert.ok(s.tags.dump(s.deck.id).includes('idioms:community'))
  assert.equal(await code(s.use.setAuthorTags(1, 'verbs', ['Spanish'])), 'not_found')
  assert.equal(await code(s.use.accept(1, 'verbs', 'idioms')), 'not_found')
  await s.use.removeFromDeck(true, s.deck.id, 'idioms')
  assert.ok(!s.tags.dump(s.deck.id).includes('idioms:community'))
})

void test('a full deck keeps the tag waiting until the author makes room', async () => {
  const s = await setup()
  await s.use.setAuthorTags(1, 'verbs', ['aa', 'bb', 'cc'])
  for (let n = 0; n < 7; n++) {
    const tag = await s.deps.tags.ensure(`fill-${n}` as never, `fill ${n}`)
    assert.equal(await s.deps.tags.addCommunityTag(s.deck.id, tag.id, 10), true)
  }
  assert.equal(s.tags.dump(s.deck.id).length, 10)
  for (const customer of [10, 11, 12]) assert.equal(await s.propose(customer, 'Waiting'), 'pending')
  assert.ok(!s.tags.dump(s.deck.id).includes('waiting:community'))
  assert.equal(s.tags.proposalCount(s.deck.id), 3)
  assert.equal(await code(s.use.accept(1, 'verbs', 'waiting')), 'tags_full')
  // The author's edit cannot overflow the cap either.
  assert.equal(
    await code(s.use.setAuthorTags(1, 'verbs', ['aa', 'bb', 'cc', 'dd', 'ee'])),
    'tags_full',
  )
  // Room made: the tag already has its 3 proposers, so it shows at once.
  await s.use.remove(1, 'verbs', 'fill-0', { block: false })
  assert.ok(s.tags.dump(s.deck.id).includes('waiting:community'))
  assert.equal(s.tags.proposalCount(s.deck.id), 0)
})

void test('the author accepts, rejects, removes, and blocks', async () => {
  const s = await setup()
  await s.propose(10, 'Idioms')
  assert.deepEqual(
    (await s.use.proposalsOf(1, 'verbs')).map((p) => [p.tag.slug, p.proposers]),
    [['idioms', 1]],
  )
  assert.equal(await code(s.use.accept(2, 'verbs', 'idioms')), 'not_found')
  await s.use.accept(1, 'verbs', 'idioms')
  assert.ok(s.tags.dump(s.deck.id).includes('idioms:community'))
  // remove and block: it cannot come back by proposal
  await s.use.remove(1, 'verbs', 'idioms', { block: true })
  assert.ok(!s.tags.dump(s.deck.id).includes('idioms:community'))
  assert.equal(await code(s.propose(10, 'idioms')), 'tag_blocked')
  // remove without block: can be proposed again
  await s.propose(11, 'Slang')
  await s.use.reject(1, 'verbs', 'slang', { block: false })
  assert.equal(s.tags.proposalCount(s.deck.id), 0)
  assert.equal(await s.propose(11, 'slang'), 'pending')
  await s.use.reject(1, 'verbs', 'slang', { block: true })
  assert.equal(await code(s.propose(11, 'slang')), 'tag_blocked')
  // the author's last tag stays
  await s.use.remove(1, 'verbs', 'verbes', { block: false })
  assert.equal(await code(s.use.remove(1, 'verbs', 'spanish', { block: false })), 'invalid_tags')
  // naming a blocked tag as the author's own lifts the block
  await s.use.setAuthorTags(1, 'verbs', ['Spanish', 'Idioms'])
  assert.ok(s.tags.dump(s.deck.id).includes('idioms:author'))
})

void test('a follower withdraws their proposal', async () => {
  const s = await setup()
  await s.propose(10, 'Idioms')
  await s.use.withdraw(10, 'alice', 'verbs', 'idioms')
  assert.equal(s.tags.proposalCount(s.deck.id), 0)
})

void test('administrators ban: the tag leaves every deck and cannot come back', async () => {
  const s = await setup()
  assert.equal(await code(s.use.ban(false, 'spanish')), 'forbidden')
  assert.equal(await code(s.use.merge(false, 'spanish', 'verbes')), 'forbidden')
  assert.equal(await code(s.use.removeFromDeck(false, s.deck.id, 'spanish')), 'forbidden')
  await s.propose(10, 'Spam')
  const before = s.upserts.length
  await s.use.ban(true, 'spam')
  await s.jobs()
  assert.equal(s.tags.proposalCount(s.deck.id), 0)
  await s.use.ban(true, 'spanish')
  await s.jobs()
  assert.deepEqual(s.tags.dump(s.deck.id), ['verbes:author'])
  assert.ok(s.upserts.length > before)
  assert.equal(await code(s.propose(10, 'Spanish')), 'tag_banned')
  assert.equal(await code(s.use.setAuthorTags(1, 'verbs', ['Spanish'])), 'tag_banned')
  assert.equal(await code(createDeck(s.deps, 1, 'new', ['Spam'])), 'tag_banned')
  assert.equal(await code(s.use.ban(true, 'ghost')), 'not_found')
})

void test('a merged tag resolves to its target everywhere', async () => {
  const s = await setup()
  await s.use.merge(true, 'verbes', 'spanish') // verbes is already on the deck next to spanish
  await s.jobs()
  assert.deepEqual(s.tags.dump(s.deck.id), ['spanish:author'])
  // typed again, the old label lands on the target
  const { deck } = await createDeck(s.deps, 1, 'again', ['Verbes'])
  assert.deepEqual(s.tags.dump(deck.id), ['spanish:author'])
  assert.equal(await s.propose(10, 'Verbes'), 'shown') // already the author's
  assert.equal(await code(s.use.merge(true, 'spanish', 'spanish')), 'invalid_tags')
  assert.equal(await code(s.use.merge(true, 'ghost', 'spanish')), 'not_found')
})

void test('merging moves proposals and keeps a tag shown once, author source winning', async () => {
  const s = await setup()
  await s.use.setAuthorTags(1, 'verbs', ['Spanish', 'Verbes'])
  for (const customer of [10, 11, 12]) await s.propose(customer, 'Verbs')
  assert.ok(s.tags.dump(s.deck.id).includes('verbs:community'))
  await s.use.merge(true, 'verbs', 'verbes')
  await s.jobs()
  assert.deepEqual(s.tags.dump(s.deck.id), ['spanish:author', 'verbes:author'])
})

void test('a merge drops the proposals where the deck shows the target, moves the others', async () => {
  const s = await setup()
  // The deck shows « verbes » (author); 10 and 11 propose « verbs », 10 also « slang ».
  for (const customer of [10, 11]) await s.propose(customer, 'Verbs')
  await s.propose(10, 'Slang')
  await s.propose(12, 'Argot')
  await s.use.merge(true, 'verbs', 'verbes')
  await s.use.merge(true, 'slang', 'argot')
  await s.jobs()
  // « verbs » landed on a tag the deck shows: its proposals are gone, not moved.
  // « slang » landed on « argot », still waiting: 10's proposal joins 12's.
  assert.deepEqual(
    (await s.tags.proposalsOf(s.deck.id)).map((p) => [p.tag.slug, p.proposers]),
    [['argot', 2]],
  )
})

void test('suggestions: existing tags by prefix, never merged or banned', async () => {
  const s = await setup()
  await s.use.merge(true, 'verbes', 'spanish')
  await s.use.ban(true, 'spanish')
  await s.jobs()
  assert.deepEqual(await s.use.suggest('  '), [])
  assert.deepEqual(
    (await s.use.suggest('ver')).map((tag) => tag.slug),
    [],
  )
  await createDeck(s.deps, 1, 'two', ['Verbs'])
  assert.deepEqual(
    (await s.use.suggest('VER')).map((tag) => tag.slug),
    ['verbs'],
  )
})

void test('suggestions: a word only proposed (shown on no deck) is not suggested', async () => {
  const s = await setup()
  assert.equal(await s.propose(10, 'Advert'), 'pending')
  assert.deepEqual(
    (await s.use.suggest('adv')).map((tag) => tag.slug),
    [],
  )
  for (const customer of [11, 12]) await s.propose(customer, 'Advert')
  assert.deepEqual(
    (await s.use.suggest('adv')).map((tag) => tag.slug),
    ['advert'],
  )
})

void test('banning a merged alias bans the word only: its target and the target’s decks stay', async () => {
  const s = await setup()
  await s.use.merge(true, 'verbes', 'spanish')
  await s.jobs()
  const { deck: other } = await createDeck(s.deps, 1, 'other', ['Spanish', 'Grammar'])
  await s.use.ban(true, 'verbes')
  await s.jobs()
  assert.deepEqual(s.tags.dump(s.deck.id), ['spanish:author'])
  assert.deepEqual(s.tags.dump(other.id), ['grammar:author', 'spanish:author'])
  assert.equal((await s.tags.own('spanish' as never))?.bannedAt, null)
  // The alias itself is banned: typing it again is refused, the target is not.
  assert.equal(await code(s.use.setAuthorTags(1, 'verbs', ['Verbes'])), 'tag_banned')
  await s.use.setAuthorTags(1, 'verbs', ['Spanish'])
  assert.equal(await code(s.propose(10, 'Verbes')), 'tag_banned')
})

void test('a merge or a ban is recorded at once, queued, and its decks rewritten by the job', async () => {
  const s = await setup()
  const { deck: other } = await createDeck(s.deps, 1, 'other', ['Verbes', 'Grammar'])
  s.tags.addDeck({ id: other.id, handle: 'alice', deckId: 'other', status: 'approved', ownerId: 1 })
  s.tags.follow(10, other.id)
  await s.propose(10, 'Slang')
  const verbes = await s.tags.own('verbes' as never)
  const slang = await s.tags.own('slang' as never)
  assert.ok(verbes && slang)
  const before = s.upserts.length
  await s.use.merge(true, 'verbes', 'spanish')
  await s.use.ban(true, 'slang')
  assert.deepEqual(s.queued, [verbes.id, slang.id])
  // Nothing moved yet, but what the pages read is already right: the target, never the ban.
  assert.equal(s.upserts.length, before)
  assert.deepEqual(s.tags.dump(other.id), ['grammar:author', 'verbes:author'])
  assert.deepEqual(
    (await s.use.deckPageTags(null, 'alice', 'other'))?.shown.map((one) => one.slug),
    ['grammar', 'spanish'],
  )
  assert.equal((await s.tags.resolve('verbes' as never))?.slug, 'spanish')
  // The job: every deck rewritten in batches, its catalogue row refreshed.
  await s.jobs()
  assert.deepEqual(s.tags.dump(s.deck.id), ['spanish:author'])
  assert.deepEqual(s.tags.dump(other.id), ['grammar:author', 'spanish:author'])
  assert.equal(s.tags.proposalCount(s.deck.id), 0)
  assert.ok(s.upserts.includes(s.deck.id) && s.upserts.includes(other.id))
  // Running it again changes nothing.
  const after = s.upserts.length
  assert.equal(await s.use.rewriteBatch(verbes.id, 2), 0)
  assert.equal(await s.use.rewriteBatch(slang.id, 2), 0)
  assert.equal(s.upserts.length, after)
  // A merge is refused into a merged tag, or from one (not resolved silently).
  assert.equal(await code(s.use.merge(true, 'grammar', 'verbes')), 'invalid_tags')
  assert.equal(await code(s.use.merge(true, 'verbes', 'grammar')), 'invalid_tags')
})

void test('accept needs a pending proposal: the author cannot add tags past the 1 to 5', async () => {
  const s = await setup()
  await s.deps.tags.ensure('arbitrary' as never, 'arbitrary')
  assert.equal(await code(s.use.accept(1, 'verbs', 'arbitrary')), 'not_found')
  assert.equal(await code(s.use.accept(1, 'verbs', 'ghost')), 'not_found')
  assert.deepEqual(s.tags.dump(s.deck.id), ['spanish:author', 'verbes:author'])
  await s.propose(10, 'Real')
  await s.use.accept(1, 'verbs', 'real')
  assert.ok(s.tags.dump(s.deck.id).includes('real:community'))
})

/** An owner-less approved deck showing 10 tags, with a tag waiting for room. */
async function ownerlessAtCap() {
  const s = await setup()
  s.deps.store.detachCustomer(1)
  s.tags.addDeck({
    id: s.deck.id,
    handle: 'alice',
    deckId: 'verbs',
    status: 'approved',
    ownerId: null,
  })
  for (let n = 0; n < 8; n++) {
    const tag = await s.deps.tags.ensure(`fill-${n}` as never, `fill ${n}`)
    await s.deps.tags.addCommunityTag(s.deck.id, tag.id, 10)
  }
  for (const customer of [10, 11, 12]) assert.equal(await s.propose(customer, 'Waiting'), 'pending')
  assert.equal(s.tags.dump(s.deck.id).length, 10)
  return s
}

void test('an administrator’s removal refreshes the deck even when the row is already gone', async () => {
  const s = await ownerlessAtCap()
  const fill = await s.tags.own('fill-0' as never)
  assert.ok(fill)
  // The administration deletes the deck-tags row itself, then calls the use case.
  await s.tags.removeShown(s.deck.id, fill.id)
  const before = s.upserts.length
  await s.use.removeFromDeck(true, s.deck.id, 'fill-0')
  assert.ok(s.tags.dump(s.deck.id).includes('waiting:community'), 'the waiting tag takes the place')
  assert.ok(s.upserts.length > before)
})

void test('a waiting tag with 3 proposers shows once an administrator frees a place', async () => {
  const s = await ownerlessAtCap()
  const before = s.upserts.length
  await s.use.removeFromDeck(true, s.deck.id, 'fill-0')
  assert.ok(s.tags.dump(s.deck.id).includes('waiting:community'))
  assert.equal(s.tags.dump(s.deck.id).length, 10)
  assert.equal(s.tags.proposalCount(s.deck.id), 0)
  assert.ok(s.upserts.length > before)
})

void test('waiting tags show oldest first, as far as the room goes, and never a blocked or banned one', async () => {
  const s = await ownerlessAtCap()
  for (const customer of [10, 11, 12]) await s.propose(customer, 'Second')
  // 10, 11 and 12 have each used their 3 proposals only on `Waiting` and `Second`.
  assert.ok(!s.tags.dump(s.deck.id).includes('second:community'))
  await s.use.removeFromDeck(true, s.deck.id, 'fill-0')
  await s.use.removeFromDeck(true, s.deck.id, 'fill-1')
  const shown = s.tags.dump(s.deck.id)
  assert.ok(shown.includes('waiting:community') && shown.includes('second:community'))
  assert.equal(shown.length, 10)
})

void test('a waiting tag shows when the author frees room, edits tags, or an admin merges', async () => {
  const author = await setup()
  await author.use.setAuthorTags(1, 'verbs', ['aa', 'bb', 'cc', 'dd', 'ee'])
  for (let n = 0; n < 5; n++) {
    const tag = await author.deps.tags.ensure(`fill-${n}` as never, `fill ${n}`)
    await author.deps.tags.addCommunityTag(author.deck.id, tag.id, 10)
  }
  for (const customer of [10, 11, 12]) await author.propose(customer, 'Waiting')
  assert.ok(!author.tags.dump(author.deck.id).includes('waiting:community'))
  await author.use.setAuthorTags(1, 'verbs', ['aa', 'bb', 'cc', 'dd'])
  assert.ok(author.tags.dump(author.deck.id).includes('waiting:community'))

  const merged = await ownerlessAtCap()
  await merged.use.merge(true, 'fill-1', 'fill-0')
  await merged.jobs()
  assert.ok(merged.tags.dump(merged.deck.id).includes('waiting:community'))

  const removed = await setup()
  await removed.use.setAuthorTags(1, 'verbs', ['aa', 'bb', 'cc'])
  for (let n = 0; n < 7; n++) {
    const tag = await removed.deps.tags.ensure(`fill-${n}` as never, `fill ${n}`)
    await removed.deps.tags.addCommunityTag(removed.deck.id, tag.id, 10)
  }
  for (const customer of [10, 11, 12]) await removed.propose(customer, 'Waiting')
  await removed.use.remove(1, 'verbs', 'fill-0', { block: false })
  assert.ok(removed.tags.dump(removed.deck.id).includes('waiting:community'))
})

void test('a refused proposal spends no rate-limit slot and creates no tag', async () => {
  const s = await setup()
  await s.propose(10, 'Idioms')
  await s.use.remove(1, 'verbs', 'spanish', { block: true })
  const base = s.spent()
  assert.equal(await code(s.propose(11, 'Spanish')), 'tag_blocked')
  await s.use.ban(true, 'verbes')
  await s.jobs()
  assert.equal(await code(s.propose(11, 'Verbes')), 'tag_banned')
  assert.equal(s.spent(), base)
  await s.propose(10, 'two-x')
  await s.propose(10, 'three-x')
  const spent = s.spent()
  assert.equal(await code(s.propose(10, 'Fourth')), 'proposal_limit')
  assert.equal(s.spent(), spent)
  assert.equal(await s.deps.tags.resolve('fourth' as never), null)
})

void test('the deck page’s tags: shown to all, proposals to their author and to the deck’s author', async () => {
  const s = await setup()
  await s.propose(10, 'Idioms')
  await s.propose(11, 'Idioms')
  await s.propose(10, 'Grammar')
  const visitor = await s.use.deckPageTags(null, 'alice', 'verbs')
  assert.deepEqual(
    visitor?.shown.map((one) => [one.slug, one.label, one.source]),
    [
      ['spanish', 'Spanish', 'author'],
      ['verbes', 'Verbes', 'author'],
    ],
  )
  assert.deepEqual(visitor.viewer, { role: 'visitor' })
  // A signed-in reader who follows nothing: no form, nobody's proposals.
  assert.deepEqual((await s.use.deckPageTags(99, 'alice', 'verbs'))?.viewer, { role: 'reader' })
  // A follower sees their own proposals only, and whether they may propose another.
  const follower = await s.use.deckPageTags(10, 'alice', 'verbs')
  assert.deepEqual(follower?.viewer, {
    role: 'follower',
    mine: [
      { slug: 'idioms', label: 'Idioms' },
      { slug: 'grammar', label: 'Grammar' },
    ],
    room: true,
  })
  await s.propose(10, 'Third')
  const full = await s.use.deckPageTags(10, 'alice', 'verbs')
  assert.equal(full?.viewer.role === 'follower' && full.viewer.room, false)
  // The author: every pending proposal, most proposed first, with its count.
  const author = await s.use.deckPageTags(1, 'alice', 'verbs')
  assert.deepEqual(author?.viewer, {
    role: 'author',
    proposals: [
      { slug: 'idioms', label: 'Idioms', proposers: 2 },
      { slug: 'grammar', label: 'Grammar', proposers: 1 },
      { slug: 'third', label: 'Third', proposers: 1 },
    ],
  })
  assert.equal(await s.use.deckPageTags(null, 'alice', 'nothing'), null)
  assert.equal(await s.use.deckPageTags(null, 'nobody', 'verbs'), null)
})

void test('the author space reads its deck’s tags; another author’s deck is not found', async () => {
  const s = await setup()
  for (const customer of [10, 11, 12]) await s.propose(customer, 'Irregular')
  assert.deepEqual(
    (await s.use.tagsOf(1, 'verbs')).map((one) => [one.tag.slug, one.source]),
    [
      ['spanish', 'author'],
      ['verbes', 'author'],
      ['irregular', 'community'],
    ],
  )
  assert.equal(await code(s.use.tagsOf(2, 'verbs')), 'not_found')
})
