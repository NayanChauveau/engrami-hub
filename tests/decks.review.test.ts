import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { EditionSource } from '../src/modules/decks/admin/EditionSource'
import { forgiving } from '../src/modules/decks/application/catalogue-index'
import { reviewDeck } from '../src/modules/decks/domain/review'
import {
  chooseHandle,
  createDeck,
  regenerateToken,
  type DecksDeps,
} from '../src/modules/decks/application/decks'
import {
  approveDeck,
  hideDeck,
  pendingDecks,
  reviewSource,
  revokeAccountDeckTokens,
} from '../src/modules/decks/application/review'
import type { Provenance } from '../src/modules/decks/domain/trusted-publishing'
import { authorDeck, authorSpace } from '../src/modules/decks/application/author-space'
import { DecksError } from '../src/modules/decks/domain/errors'
import { runAuthorAction, type AuthorActionEnv } from '../src/modules/decks/ui/author-action'
import { inMemoryDecksStore } from './support/in-memory-decks'
import { present } from './support/present'
import { TEST_TAGS, taggingDeps } from './support/in-memory-tags'

const random = (n: number) => new Uint8Array(randomBytes(n))
const hash = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

function deps(): DecksDeps & { store: ReturnType<typeof inMemoryDecksStore> } {
  let now = Date.parse('2026-11-26T10:00:00Z')
  return {
    store: inMemoryDecksStore(),
    ...taggingDeps(),
    random,
    hash,
    clock: () => new Date((now += 1000)),
  }
}
const code = async (promise: Promise<unknown>) => {
  try {
    await promise
  } catch (error) {
    if (error instanceof DecksError) return error.code
    throw error
  }
  return 'resolved'
}

void test('reviewDeck: approval, hiding with a reason, refused transitions', () => {
  assert.deepEqual(reviewDeck({ status: 'pending' }, 'approved', null), {
    ok: true,
    value: { status: 'approved', hiddenReason: null },
  })
  assert.deepEqual(reviewDeck({ status: 'approved' }, 'hidden', '  Spam  '), {
    ok: true,
    value: { status: 'hidden', hiddenReason: 'Spam' },
  })
  for (const reason of [null, '', '   \n'])
    assert.deepEqual(reviewDeck({ status: 'pending' }, 'hidden', reason), {
      ok: false,
      error: 'reason_required',
    })
  assert.deepEqual(reviewDeck({ status: 'approved' }, 'pending', null), {
    ok: false,
    error: 'transition_refused',
  })
  assert.deepEqual(reviewDeck({ status: 'approved' }, 'approved', null), {
    ok: false,
    error: 'transition_refused',
  })
  // Restoring a deck hidden by mistake clears its reason.
  assert.deepEqual(reviewDeck({ status: 'hidden' }, 'approved', 'old reason'), {
    ok: true,
    value: { status: 'approved', hiddenReason: null },
  })
})

void test('approveDeck: a pending deck of a deleted account can be approved', async () => {
  const d = deps()
  await chooseHandle(d, 1, 'alice')
  const { deck } = await createDeck(d, 1, 'verbs', TEST_TAGS)
  d.store.detachCustomer(1)
  assert.equal((await approveDeck(d, deck.id)).status, 'approved')
})

void test('approveDeck and hideDeck follow the review rules', async () => {
  const d = deps()
  await chooseHandle(d, 1, 'alice')
  const { deck } = await createDeck(d, 1, 'verbs', TEST_TAGS)
  assert.equal(await code(hideDeck(d, deck.id, ' ')), 'reason_required')
  assert.equal(present(await d.store.deckById(deck.id)).status, 'pending', 'nothing written')
  const approved = await approveDeck(d, deck.id)
  assert.equal(approved.status, 'approved')
  assert.equal(await code(approveDeck(d, deck.id)), 'transition_refused')
  const hidden = await hideDeck(d, deck.id, 'Contenu sans licence')
  assert.equal(hidden.status, 'hidden')
  assert.equal(hidden.hiddenReason, 'Contenu sans licence')
  assert.equal(await code(approveDeck(d, 999)), 'not_found')
  assert.equal(await code(hideDeck(d, 999, 'x')), 'not_found')
})

void test('pendingDecks lists the decks awaiting review, once they received a version', async () => {
  const d = deps()
  await chooseHandle(d, 1, 'alice')
  await chooseHandle(d, 2, 'bob')
  const { deck: verbs } = await createDeck(d, 1, 'verbs', TEST_TAGS)
  const { deck: kanji } = await createDeck(d, 2, 'kanji', TEST_TAGS)
  await createDeck(d, 2, 'empty', TEST_TAGS) // created, nothing received: nothing to review yet
  for (const deck of [verbs, kanji])
    d.store.addVersion(deck.id, 'fr', { version: 'v1', receivedAt: new Date(), notes: 12 })
  await approveDeck(d, verbs.id)
  const pending = await pendingDecks(d)
  assert.deepEqual(
    pending.map(({ handle, deckId }) => `${handle}/${deckId}`),
    ['bob/kanji'],
  )
  assert.deepEqual(
    pending[0]?.editions.map(({ code, notes, version }) => ({ code, notes, version })),
    [{ code: 'fr', notes: 12, version: 'v1' }],
  )
})

const SHA = 'abc1234def5678abc1234def5678abc1234def56'
const provenance = (over: Partial<Provenance> = {}): Provenance => ({
  repositoryId: 5_000_000_002,
  repository: 'octo-author/verbs-deck',
  private: false,
  sha: SHA,
  ref: 'refs/heads/main',
  workflowRef: 'octo-author/verbs-deck/.github/workflows/deck.yml@refs/heads/main',
  runUrl: 'https://github.com/octo-author/verbs-deck/actions/runs/1/attempts/1',
  ...over,
})

void test('the review list shows the verified source or unverified source per edition', async () => {
  const d = deps()
  await chooseHandle(d, 1, 'alice')
  const { deck } = await createDeck(d, 1, 'verbs', TEST_TAGS)
  const at = (day: number) => new Date(`2026-11-${String(day).padStart(2, '0')}T10:00:00Z`)
  // The latest version's source counts: an older verified one does not vouch for `de`.
  d.store.addVersion(deck.id, 'de', {
    version: 'v1',
    receivedAt: at(1),
    notes: 3,
    source: provenance(),
  })
  d.store.addVersion(deck.id, 'de', { version: 'v2', receivedAt: at(2), notes: 3 })
  d.store.addVersion(deck.id, 'en', {
    version: 'v1',
    receivedAt: at(1),
    notes: 3,
    source: provenance({ private: true }),
  })
  d.store.addVersion(deck.id, 'fr', {
    version: 'v1',
    receivedAt: at(1),
    notes: 3,
    source: provenance(),
  })
  const editions = (await pendingDecks(d))[0]?.editions ?? []
  assert.deepEqual(
    editions.map(({ code, source }) => [code, source?.sha ?? null]),
    [
      ['de', null],
      ['en', SHA],
      ['fr', SHA],
    ],
  )
  const html = (code: string) =>
    renderToStaticMarkup(
      createElement(EditionSource, {
        source: reviewSource(editions.find((edition) => edition.code === code)?.source ?? null),
      }),
    )
  assert.ok(html('de').includes('source non vérifiée'), html('de'))
  assert.ok(!html('de').includes('<a'), html('de'))
  // A public repository: its name and commit, each a link.
  const fr = html('fr')
  assert.ok(fr.includes('source vérifiée'), fr)
  assert.ok(fr.includes('href="https://github.com/octo-author/verbs-deck"'), fr)
  assert.ok(fr.includes(`href="https://github.com/octo-author/verbs-deck/commit/${SHA}"`), fr)
  assert.ok(fr.includes('abc1234'), fr)
  // A private one: the administrator still reads its name and commit, never as links.
  const en = html('en')
  assert.ok(en.includes('source vérifiée'), en)
  assert.ok(en.includes('octo-author/verbs-deck') && en.includes('dépôt privé'), en)
  assert.ok(en.includes('abc1234') && !en.includes('<a'), en)
  assert.equal(reviewSource(null), null)
})

void test('revokeAccountDeckTokens revokes the tokens of the account’s decks and changes no status', async () => {
  const d = deps()
  await chooseHandle(d, 1, 'alice')
  await chooseHandle(d, 2, 'bob')
  const { deck: a } = await createDeck(d, 1, 'a', TEST_TAGS)
  const { deck: b } = await createDeck(d, 1, 'b', TEST_TAGS)
  const { deck: c } = await createDeck(d, 1, 'c', TEST_TAGS)
  const { deck: bobs } = await createDeck(d, 2, 'kanji', TEST_TAGS)
  // Decks start without a token: each gets one, as « Create a token » does.
  await regenerateToken(d, 1, 'a')
  await regenerateToken(d, 1, 'b')
  const cToken = await regenerateToken(d, 1, 'c')
  await regenerateToken(d, 2, 'kanji')
  await approveDeck(d, a.id)
  await hideDeck(d, c.id, 'Doublon')
  assert.equal(await revokeAccountDeckTokens(d, 1), 3)
  const expected = [
    [a.id, 'approved'],
    [b.id, 'pending'],
    [c.id, 'hidden'],
  ] as const
  for (const [id, status] of expected) {
    assert.equal(present(await d.store.deckById(id)).status, status)
    assert.equal(d.store.tokenHashOf(id), null, 'token revoked')
  }
  assert.equal(present(await d.store.deckById(c.id)).hiddenReason, 'Doublon')
  assert.equal(await d.store.deckByTokenHash(hash(cToken)), null)
  assert.equal(present(await d.store.deckById(bobs.id)).status, 'pending', 'other authors kept')
  assert.notEqual(d.store.tokenHashOf(bobs.id), null)
  assert.equal(await revokeAccountDeckTokens(d, 3), 0, 'an account without a handle: nothing to do')
  // Once the account is detached, the review still works and the handle stays reserved.
  d.store.detachCustomer(1)
  assert.equal((await approveDeck(d, b.id)).status, 'approved')
  assert.equal((await hideDeck(d, a.id, 'Retrait demandé')).status, 'hidden')
  assert.equal((await approveDeck(d, c.id)).status, 'approved')
  assert.equal(await code(chooseHandle(d, 4, 'alice')), 'handle_taken')
})

void test('authorSpace and authorDeck show only the customer’s own decks', async () => {
  const d = deps()
  assert.deepEqual(await authorSpace(d, 1), { author: null, decks: [] })
  await chooseHandle(d, 1, 'alice')
  await chooseHandle(d, 2, 'bob')
  await createDeck(d, 1, 'verbs', TEST_TAGS)
  const { deck: kanji } = await createDeck(d, 1, 'kanji', TEST_TAGS)
  await createDeck(d, 2, 'other', TEST_TAGS)
  const space = await authorSpace(d, 1)
  assert.equal(space.author?.handle, 'alice')
  assert.deepEqual(
    space.decks.map((deck) => deck.deckId),
    ['kanji', 'verbs'],
  )
  d.store.addVersion(kanji.id, 'en', { version: 'v1', receivedAt: new Date(1000), notes: 3 })
  d.store.addVersion(kanji.id, 'en', { version: 'v2', receivedAt: new Date(2000), notes: 4 })
  d.store.addVersion(kanji.id, 'fr', { version: 'v1', receivedAt: new Date(1500), notes: 3 })
  const view = await authorDeck(d, 1, 'kanji')
  assert.equal(view.author.handle, 'alice')
  assert.equal(view.deck.id, kanji.id)
  assert.deepEqual(
    view.editions.map((edition) => [edition.code, edition.versions.map((v) => v.version)]),
    [
      ['en', ['v2', 'v1']],
      ['fr', ['v1']],
    ],
  )
  assert.equal(await code(authorDeck(d, 1, 'other')), 'not_found')
  assert.equal(await code(authorDeck(d, 2, 'kanji')), 'not_found')
  assert.equal(await code(authorDeck(d, 3, 'kanji')), 'not_found')
})

void test('author actions: refused during maintenance or without a session, rules as codes', async () => {
  const reported: string[] = []
  const env = (blocked: boolean, customer: number | null): AuthorActionEnv<string> => ({
    visitorBlocked: async () => blocked,
    payload: async () => 'payload',
    customer: async () => customer,
    report: (_error, action) => {
      reported.push(action)
    },
  })
  const calls: string[] = []
  const action = async (payload: string, customerId: number) => {
    calls.push(`${payload}:${String(customerId)}`)
    return { ok: true as const }
  }
  assert.deepEqual(await runAuthorAction(env(true, 1), 'a', action), {
    ok: false,
    error: 'maintenance',
  })
  assert.deepEqual(await runAuthorAction(env(false, null), 'a', action), {
    ok: false,
    error: 'signed_out',
  })
  assert.deepEqual(calls, [], 'nothing runs while visitors are kept out or signed out')
  assert.deepEqual(await runAuthorAction(env(false, 7), 'a', action), { ok: true })
  assert.deepEqual(calls, ['payload:7'])
  const refused = await runAuthorAction(env(false, 7), 'a', async () => {
    throw new DecksError('handle_taken')
  })
  assert.deepEqual(refused, { ok: false, error: 'handle_taken' })
  const broken = await runAuthorAction(env(false, 7), 'create-deck', async () => {
    throw new Error('database down')
  })
  assert.deepEqual(broken, { ok: false, error: 'unexpected' })
  assert.deepEqual(reported, ['create-deck'])
})

void test('approveDeck refuses a deck without a tag of its author, hiding does not need one', async () => {
  const d = deps()
  await chooseHandle(d, 1, 'alice')
  const { deck } = await createDeck(d, 1, 'verbs', TEST_TAGS)
  assert.equal(await d.tags.setAuthorTags(deck.id, [], 5), true)
  assert.equal(await code(approveDeck(d, deck.id)), 'missing_tags')
  assert.equal(present(await d.store.deckById(deck.id)).status, 'pending', 'nothing written')
  assert.equal(await code(hideDeck(d, deck.id, 'Spam')), 'resolved')
})

void test('forgiving: a failing write is reported with the deck and never thrown', async () => {
  const seen: [string, number][] = []
  const writes = forgiving({ upsertDeck: () => Promise.reject(new Error('down')) }, (error, deck) =>
    seen.push([(error as Error).message, deck]),
  )
  await writes.upsertDeck(5)
  assert.deepEqual(seen, [['down', 5]])
  // A failing report is swallowed too.
  await forgiving({ upsertDeck: () => Promise.reject(new Error('x')) }, () => {
    throw new Error('log down')
  }).upsertDeck(6)
})
