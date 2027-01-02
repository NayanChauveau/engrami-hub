import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  forgetCardSuggestionsOf,
  payloadCardSuggestionsStore,
} from '../src/modules/decks/adapters/payload/card-suggestions-store'
import {
  payloadGithubLinksStore,
  purgeExpiredGithubLinkStates,
  removeGithubLinksOfCustomer,
} from '../src/modules/decks/adapters/payload/github-links-store'
import {
  payloadPublishSessionsStore,
  removePublishSessionsOfCustomer,
} from '../src/modules/decks/adapters/payload/publish-sessions-store'
import { fakeDrizzle } from './support/fake-drizzle'
import { present } from './support/present'

// What the stores of « Suggest a fix » ask of the database, and how they read its answers. The
// statements run for real in tests/decks.card-suggestions.integration.ts and
// tests/decks.github-links.integration.ts; here a drizzle handle gives the rows and keeps the
// statements, so that the mapping and the guards of each query are checked without Docker.

const AT = new Date('2026-12-28T12:00:00.000Z')

void test('the suggestion target: the published edition, or nothing', async () => {
  const found = fakeDrizzle([
    { deck: '4', edition: '8', code: 'capitales', version: 'v3', name: 'Capitales' },
  ])
  assert.deepEqual(
    await payloadCardSuggestionsStore(found.payload).target(
      { handle: 'ada', deckId: 'demo-deck' },
      'capitales',
    ),
    { deck: 4, edition: 8, code: 'capitales', deckName: 'Capitales', version: 'v3' },
  )
  assert.match(present(found.statements[0]).text, /d\.status = 'approved'/)
  assert.deepEqual(present(found.statements[0]).values, ['capitales', 'ada', 'demo-deck'])

  for (const rows of [[], [{ deck: null, edition: '8' }], [{ deck: '4', edition: 'x' }]])
    assert.equal(
      await payloadCardSuggestionsStore(fakeDrizzle(rows).payload).target(
        { handle: 'ada', deckId: 'demo-deck' },
        'capitales',
      ),
      null,
    )
})

void test('a block, the usage windows (an hour, a day) and the counts read', async () => {
  const { payload, statements } = fakeDrizzle(
    [{ '?column?': 1 }],
    [],
    [{ account_hour: '2', account_day: '5', deck_day: '9' }],
    [],
  )
  const store = payloadCardSuggestionsStore(payload)
  assert.equal(await store.isBlocked(7), true)
  assert.equal(await store.isBlocked(7), false)
  assert.deepEqual(await store.usage(7, 4, AT), { accountHour: 2, accountDay: 5, deckDay: 9 })
  assert.deepEqual(await store.usage(7, 4, AT), { accountHour: 0, accountDay: 0, deckDay: 0 })
  assert.deepEqual(present(statements[2]).values, [
    7,
    '2026-12-28T11:00:00.000Z',
    7,
    4,
    '2026-12-27T12:00:00.000Z',
    7,
    4,
  ])
})

void test('adding, completing and removing a suggestion', async () => {
  const { payload, statements } = fakeDrizzle([{ id: '31' }], [], [], [])
  const store = payloadCardSuggestionsStore(payload)
  assert.equal(
    await store.add({
      deck: 4,
      edition: 'capitales',
      version: 'v3',
      guid: 'g1',
      field: 'Back',
      customer: 7,
      reportTokenHash: 'hash',
      at: AT,
    }),
    31,
  )
  assert.equal(
    await payloadCardSuggestionsStore(fakeDrizzle([]).payload).add({
      deck: 4,
      edition: 'e',
      version: 'v',
      guid: 'g',
      field: 'f',
      customer: 7,
      reportTokenHash: 'h',
      at: AT,
    }),
    0,
  )
  await store.complete(31, { number: 9, url: 'https://github.com/ada/capitales/issues/9' })
  await store.remove(31)
  // Only the hash of the report token is stored, with the learner's account, never their text.
  assert.ok(present(statements[0]).values.includes('hash'))
  assert.deepEqual(present(statements[1]).values, [
    9,
    'https://github.com/ada/capitales/issues/9',
    31,
  ])
  assert.deepEqual(present(statements[2]).values, [31])
})

void test('a report: made once, already made, or unknown (a wrong token)', async () => {
  const { payload } = fakeDrizzle([{ deck_id: '4' }], [], [{ '?column?': 1 }], [], [])
  const store = payloadCardSuggestionsStore(payload)
  assert.deepEqual(await store.report(31, 'hash', 'abusif', AT), { outcome: 'reported', deck: 4 })
  assert.deepEqual(await store.report(31, 'hash', 'abusif', AT), { outcome: 'already' })
  assert.deepEqual(await store.report(31, 'wrong', 'abusif', AT), { outcome: 'unknown' })
})

void test('settling, blocking an account and the purge count what they changed', async () => {
  const { payload, statements } = fakeDrizzle(
    [{ id: 1 }],
    [],
    [{ id: 1 }],
    [],
    [{ id: 1 }, { id: 2 }],
    [{ id: 3 }],
    [],
  )
  const store = payloadCardSuggestionsStore(payload)
  assert.equal(await store.settle(31, 'dismissed', AT), true)
  assert.equal(await store.settle(31, 'dismissed', AT), false)
  // A first block, and its open reports settle with it; a second one adds nothing.
  assert.equal(await store.block(7, 'abus', AT), true)
  assert.match(present(statements[3]).text, /outcome = 'blocked'/)
  assert.deepEqual(
    await store.purge({
      customersBefore: new Date('2026-09-29T12:00:00.000Z'),
      rowsBefore: new Date('2025-12-28T12:00:00.000Z'),
    }),
    { customers: 2, rows: 1 },
  )
  assert.equal(await store.block(7, 'abus', AT), false)
})

void test('forgetting an account clears its suggestions and its block', async () => {
  const { payload, statements } = fakeDrizzle()
  await forgetCardSuggestionsOf(payload, 7)
  assert.equal(statements.length, 2)
  assert.match(present(statements[0]).text, /SET customer_id = NULL/)
  assert.match(present(statements[1]).text, /DELETE FROM suggestion_blocks/)
})

// The GitHub links.
const linkRow = {
  deck_id: '4',
  installation: '99',
  repository_id: '12',
  owner: 'ada',
  name: 'capitales',
  owner_id: '1000',
  default_branch: 'main',
  private: false,
  broken: 'uninstalled',
  suggestions: true,
  publishing: false,
  publish_branch: 'main',
  publish_workflow: 'deck.yml',
  last_verified_publish_at: '2026-12-28T11:00:00.000Z',
}
const options = { token: () => 'secret-token', hash: (token: string) => `h(${token})` }

void test('a deck link as stored, its broken mark only when it is a known one', async () => {
  const { payload } = fakeDrizzle([linkRow], [], [{ ...linkRow, broken: 'other' }])
  const store = payloadGithubLinksStore(payload, options)
  assert.deepEqual(await store.forDeck(4), {
    deck: 4,
    installation: 99,
    repositoryId: 12,
    owner: 'ada',
    name: 'capitales',
    ownerId: 1000,
    defaultBranch: 'main',
    private: false,
    broken: 'uninstalled',
    suggestions: true,
    publishing: false,
    publishBranch: 'main',
    publishWorkflow: 'deck.yml',
    lastVerifiedPublishAt: new Date('2026-12-28T11:00:00.000Z'),
  })
  assert.equal(await store.forDeck(5), null)
  assert.equal(present(await store.forDeck(4)).broken, null)
})

void test('which decks are linked: none asked, none read; else the ids found', async () => {
  const { payload, statements } = fakeDrizzle([{ deck_id: '4' }, { deck_id: 'x' }, { deck_id: 6 }])
  const store = payloadGithubLinksStore(payload, options)
  assert.deepEqual(await store.linked([]), new Set())
  assert.equal(statements.length, 0)
  assert.deepEqual(await store.linked([4, 5, 6]), new Set([4, 6]))
  assert.deepEqual(present(statements[0]).values, [4, 5, 6])
})

void test('saving, removing, breaking and renaming a link', async () => {
  const { payload, statements } = fakeDrizzle([{ ...linkRow, broken: null }])
  const store = payloadGithubLinksStore(payload, options)
  const saved = await store.save({
    deck: 4,
    installation: 99,
    repositoryId: 12,
    owner: 'ada',
    name: 'capitales',
    ownerId: 1000,
    defaultBranch: 'main',
    private: false,
    linkedBy: 7,
    at: AT,
  })
  // The link as written comes back from the statement.
  assert.equal(saved.suggestions, true)
  await store.remove(4)
  await store.markBroken(4, 'issues_disabled')
  await store.refreshName(4, 'ada', 'capitales-2')
  assert.match(present(statements[0]).text, /ON CONFLICT \(deck_id\) DO UPDATE .* broken = NULL/)
  // Each setting is kept when the repository id is the same, the default otherwise.
  assert.match(
    present(statements[0]).text,
    /publishing = CASE WHEN l\.repository_id = EXCLUDED\.repository_id\s+THEN l\.publishing ELSE EXCLUDED\.publishing END/,
  )
  // Removing the link revokes the deck's publish sessions (marked, never deleted).
  assert.match(
    present(statements[2]).text,
    /UPDATE deck_publish_sessions SET revoked_at = now\(\), updated_at = now\(\) WHERE deck_id = \? AND revoked_at IS NULL/,
  )
  // Saving revokes the sessions unless the link was to the same repository, in the same statement.
  assert.match(
    present(statements[0]).text,
    /^WITH revoked AS \( UPDATE deck_publish_sessions SET revoked_at = now\(\).* NOT EXISTS \( SELECT 1 FROM deck_github_links WHERE deck_id = \? AND repository_id = \? \) \) INSERT INTO deck_github_links/,
  )
  assert.deepEqual(present(statements[3]).values, ['issues_disabled', 4])
  // A rename only touches a link whose names differ.
  assert.match(present(statements[4]).text, /owner <> \? OR name <> \?/)
})

void test('a state: only the token hash is stored, expired ones of a day ago are purged first', async () => {
  const { payload, statements } = fakeDrizzle()
  const token = await payloadGithubLinksStore(payload, options).newState(7, 4, AT)
  assert.equal(token, 'secret-token')
  assert.match(present(statements[0]).text, /DELETE FROM github_link_states WHERE expires_at < \?/)
  assert.deepEqual(present(statements[0]).values, ['2026-12-27T12:00:00.000Z'])
  const insert = present(statements[1])
  assert.ok(insert.values.includes('h(secret-token)'))
  assert.ok(!insert.values.includes('secret-token'))
  // Valid ten minutes.
  assert.ok(insert.values.includes('2026-12-28T12:10:00.000Z'))
})

void test('a state is taken once, by its owner, while it is valid', async () => {
  const { payload, statements } = fakeDrizzle([{ deck_id: '4' }], [])
  const store = payloadGithubLinksStore(payload, options)
  assert.equal(await store.takeState('tok', 7, AT), 4)
  assert.equal(await store.takeState('tok', 7, AT), null)
  const taken = present(statements[0])
  assert.match(taken.text, /used_at IS NULL AND expires_at > \?/)
  assert.ok(taken.values.includes('h(tok)'))
  assert.ok(taken.values.includes(7))
})

void test('the repositories to pick from are kept, read back and taken once', async () => {
  const repositories = [
    {
      id: 1,
      owner: 'ada',
      name: 'a',
      ownerId: 1000,
      defaultBranch: 'main',
      private: false,
      installation: 99,
    },
    {
      id: 2,
      owner: 'ada',
      name: 'b',
      ownerId: 1000,
      defaultBranch: 'main',
      private: false,
      installation: 99,
    },
  ]
  const stored = JSON.stringify([...repositories, { id: 'x' }, 'junk'])
  const { payload, statements } = fakeDrizzle(
    [],
    [{ deck_id: '4', repositories: stored }],
    [],
    [{ deck_id: '4', repositories }],
    [{ deck_id: 'x', repositories }],
    [{ deck_id: '4', repositories: 'null' }],
  )
  const store = payloadGithubLinksStore(payload, options)
  await store.keepRepositories('tok', repositories)
  assert.deepEqual(present(statements[0]).values, [JSON.stringify(repositories), 'h(tok)'])
  assert.deepEqual(await store.pending('tok', 7, AT), { deck: 4, repositories })
  assert.equal(await store.pending('tok', 7, AT), null)
  assert.deepEqual(await store.takePick('tok', 7, AT), { deck: 4, repositories })
  // A row without a readable deck is no pick; a list that is not a list is empty.
  assert.equal(await store.takePick('tok', 7, AT), null)
  assert.deepEqual(await store.pending('tok', 7, AT), { deck: 4, repositories: [] })
})

void test("an account's links go with it, expired states are purged: the rows counted", async () => {
  const { payload } = fakeDrizzle([{ id: 1 }, { id: 2 }], [{ id: 3 }])
  assert.equal(await removeGithubLinksOfCustomer(payload, 7), 2)
  assert.equal(await purgeExpiredGithubLinkStates(payload, AT), 1)
})

void test('turning publishing off revokes the sessions; other settings, or none, do not', async () => {
  const { payload, statements } = fakeDrizzle()
  const store = payloadGithubLinksStore(payload, options)
  await store.updateSettings(4, {})
  assert.equal(statements.length, 0)
  await store.updateSettings(4, { publishing: true, suggestions: false })
  assert.equal(statements.length, 1)
  await store.updateSettings(4, { publishing: false })
  assert.equal(statements.length, 3)
  assert.match(present(statements[2]).text, /UPDATE deck_publish_sessions SET revoked_at/)
  assert.deepEqual(present(statements[2]).values, [4])
})

void test('a known repository: a link of any deck or a verified version; a stranger is not', async () => {
  const { payload, statements } = fakeDrizzle([{ known: true }], [{ known: false }], [])
  const store = payloadGithubLinksStore(payload, options)
  assert.equal(await store.knownRepository(12), true)
  assert.equal(await store.knownRepository(13), false)
  // No row read is no proof: a stranger.
  assert.equal(await store.knownRepository(14), false)
  const asked = present(statements[0])
  assert.match(asked.text, /FROM deck_github_links WHERE repository_id = \?/)
  assert.match(asked.text, /FROM versions WHERE source_repository_id = \?/)
  assert.deepEqual(asked.values, [12, 12])
})

void test('the publish candidates: the linked decks of that repository with a known status', async () => {
  const { payload, statements } = fakeDrizzle([
    { ...linkRow, handle: 'ada', status: 'approved' },
    { ...linkRow, deck_id: '5', handle: 'bob', status: 'unknown' },
    { ...linkRow, deck_id: null, handle: 7, status: 'pending' },
  ])
  const candidates = await payloadGithubLinksStore(payload, options).publishCandidates(
    12,
    'capitales',
  )
  assert.deepEqual(
    candidates.map(({ deck, handle, status, link }) => [deck, handle, status, link.repositoryId]),
    [
      [4, 'ada', 'approved', 12],
      [0, '', 'pending', 12],
    ],
  )
  const asked = present(statements[0])
  assert.match(
    asked.text,
    /WHERE l\.repository_id = \? AND l\.publishing = true AND d\.deck_id = \?/,
  )
  assert.deepEqual(asked.values, [12, 'capitales'])
})

void test('a verified publish stamps the link and the names and privacy GitHub gave', async () => {
  const { payload, statements } = fakeDrizzle()
  await payloadGithubLinksStore(payload, options).verifiedPublish(4, AT, {
    owner: 'ada',
    name: 'capitales-2',
    private: true,
  })
  const written = present(statements[0])
  assert.match(
    written.text,
    /SET last_verified_publish_at = \?, owner = \?, name = \?, private = \?/,
  )
  assert.deepEqual(written.values, ['2026-12-28T12:00:00.000Z', 'ada', 'capitales-2', true, 4])
})

const source = {
  repositoryId: 12,
  repository: 'ada/capitales',
  private: false,
  sha: 'abc',
  ref: 'refs/heads/main',
  workflowRef: 'ada/capitales/.github/workflows/deck.yml@refs/heads/main',
  runUrl: 'https://github.com/ada/capitales/actions/runs/1',
}

void test('a publish session is created once per jti, then found by its hash while valid', async () => {
  const sessionRow = {
    deck_id: '4',
    source_repository_id: '12',
    source_repository: 'ada/capitales',
    source_private: false,
    source_sha: 'abc',
    source_ref: 'refs/heads/main',
    source_workflow_ref: source.workflowRef,
    source_run_url: source.runUrl,
  }
  const { payload, statements } = fakeDrizzle(
    [{ id: 1 }],
    [],
    [sessionRow],
    [],
    [{ id: 1 }, { id: 2 }],
  )
  const store = payloadPublishSessionsStore(payload)
  const session = { deck: 4, tokenHash: 'h', jti: 'j', expiresAt: AT, source }
  assert.equal(await store.create(session), 'created')
  // The same jti again: the unique index keeps the first, nothing is created.
  assert.equal(await store.create(session), 'jti_used')
  assert.match(present(statements[0]).text, /ON CONFLICT \(jti\) DO NOTHING RETURNING id/)
  assert.deepEqual(await store.byTokenHash('h', AT), { deck: 4, source })
  assert.equal(await store.byTokenHash('h', AT), null)
  assert.match(present(statements[2]).text, /expires_at > \? AND revoked_at IS NULL/)
  assert.deepEqual(present(statements[2]).values, ['h', '2026-12-28T12:00:00.000Z'])
  assert.equal(await store.purgeExpired(AT), 2)
})

void test("an account deletion removes the publish sessions of its author's decks", async () => {
  const { payload, statements } = fakeDrizzle([{ id: 1 }, { id: 2 }, { id: 3 }])
  assert.equal(await removePublishSessionsOfCustomer(payload, 7), 3)
  assert.match(present(statements[0]).text, /WHERE a\.customer_id = \?/)
  assert.deepEqual(present(statements[0]).values, [7])
})
