import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import type { OidcRefusal, OidcVerifier } from '../src/modules/decks/application/ports'
import {
  exchangeOidcToken,
  type ExchangeResult,
  type TrustedPublishingDeps,
} from '../src/modules/decks/application/trusted-publishing'
import type { DeckStatus } from '../src/modules/decks/domain/status'
import { inMemoryGithubLinks } from './support/in-memory-github-links'
import { inMemoryPublishSessions } from './support/in-memory-publish-sessions'

// The exchange of a GitHub Actions OIDC token for an `ens_` publish token: one test per refusal,
// in the spec's order, then what a success records and the replays it refuses.

const T0 = new Date('2026-12-29T10:00:00Z')
const DECK = 42
const OTHER_DECK = 43
const REPO_ID = 555
const OWNER_ID = 1000
const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

/** GitHub's claims, as the verified payload carries them (snake_case, ids as strings). */
const claims = (overrides: Record<string, unknown> = {}) => ({
  repository: 'octo-author/verbs-deck',
  repository_id: String(REPO_ID),
  repository_owner_id: String(OWNER_ID),
  event_name: 'push',
  ref: 'refs/heads/main',
  workflow_ref: 'octo-author/verbs-deck/.github/workflows/deck.yml@refs/heads/main',
  sha: 'a1b2c3d4',
  run_id: '777',
  run_attempt: '2',
  jti: 'jti-1',
  repository_visibility: 'public',
  ...overrides,
})

type Verdict = Awaited<ReturnType<OidcVerifier['verify']>>

function setup(options: { status?: DeckStatus; wait?: number | null } = {}) {
  const links = inMemoryGithubLinks()
  const sessions = inMemoryPublishSessions()
  const verdicts = new Map<string, Verdict>()
  const verified: string[] = []
  const limited: number[] = []
  const logs: { message: string; data: Record<string, unknown> }[] = []
  let counter = 0
  let byte = 0
  const link = async (
    deck: number,
    facts: { deckId?: string; handle?: string; status?: DeckStatus } = {},
    repository: { id?: number; owner?: string; name?: string } = {},
  ) => {
    links.decks.set(deck, {
      deckId: facts.deckId ?? 'demo-deck',
      handle: facts.handle ?? 'octo-author',
      status: facts.status ?? options.status ?? 'approved',
    })
    await links.save({
      deck,
      installation: 9,
      repositoryId: repository.id ?? REPO_ID,
      owner: repository.owner ?? 'octo-author',
      name: repository.name ?? 'verbs-deck',
      ownerId: OWNER_ID,
      defaultBranch: 'main',
      private: false,
      linkedBy: 7,
      at: T0,
    })
  }
  const deps: TrustedPublishingDeps = {
    verifier: {
      verify: async (jwt) => {
        verified.push(jwt)
        return verdicts.get(jwt) ?? { ok: false, reason: 'signature' }
      },
    },
    links,
    sessions,
    random: (n) => new Uint8Array(n).fill(++byte),
    hash: sha256,
    clock: () => T0,
    rateLimit: (repositoryId) => {
      limited.push(repositoryId)
      return options.wait ?? null
    },
    log: (message, data) => {
      logs.push({ message, data })
    },
    authorSpaceUrl: 'https://hub.example/en/compte/decks',
  }
  /** A JWT the fake verifier accepts with these claims. */
  const mint = (overrides: Record<string, unknown> = {}) => {
    const jwt = `eyJhbGciOiJSUzI1NiJ9.signed-${String(++counter)}.c2lnbmF0dXJl`
    verdicts.set(jwt, { ok: true, payload: claims(overrides) })
    return jwt
  }
  const refusing = (reason: OidcRefusal) => {
    const jwt = `eyJhbGciOiJSUzI1NiJ9.refused-${String(++counter)}.c2lnbmF0dXJl`
    verdicts.set(jwt, { ok: false, reason })
    return jwt
  }
  // Without a deck argument, `demo-deck`; an explicit `undefined` stays undefined.
  const exchange = (oidc: unknown, ...deck: [unknown?]) =>
    exchangeOidcToken(deps, { oidc, deck: deck.length ? deck[0] : 'demo-deck' })
  return { links, sessions, link, mint, refusing, exchange, verified, limited, logs }
}

const refusal = (result: ExchangeResult) => {
  assert.notEqual(result.httpStatus, 200)
  const body = result.body as { status: string; errors: { where: string; message: string }[] }
  assert.equal(body.status, 'rejected')
  assert.equal(body.errors.length, 1)
  return { status: result.httpStatus, ...body.errors[0] }
}

const success = (result: ExchangeResult) => {
  assert.equal(result.httpStatus, 200)
  return result.body as { token: string; expiresAt: string; deck: string; repository: string }
}

const REQUEST = 'Send {"oidc": "<GitHub OIDC token>", "deck": "<deck id>"}.'

void test('a body without string oidc and deck, or a deck of another shape, is a 400 before any check', async () => {
  const t = setup()
  await t.link(DECK)
  const jwt = t.mint()
  for (const [oidc, deck] of [
    [undefined, 'demo-deck'],
    [42, 'demo-deck'],
    [jwt, undefined],
    [jwt, ['demo-deck']],
    [jwt, 'Demo Deck'],
    [jwt, 'octo-author/demo-deck/extra'],
    [jwt, 'Octo-Author/demo-deck'],
    [jwt, '/demo-deck'],
    [jwt, ''],
  ] as const) {
    assert.deepEqual(refusal(await t.exchange(oidc, deck)), {
      status: 400,
      where: 'request',
      message: REQUEST,
    })
  }
  assert.deepEqual(t.verified, [])
  assert.equal(t.sessions.rows.size, 0)
})

void test('a token the verifier refuses, or whose claims cannot be read, is a 401 oidc', async () => {
  const t = setup()
  await t.link(DECK)
  const invalid = { status: 401, where: 'oidc', message: 'Invalid GitHub OIDC token.' }
  for (const reason of ['malformed', 'signature', 'issuer', 'audience', 'expired'] as const)
    assert.deepEqual(refusal(await t.exchange(t.refusing(reason))), invalid)
  assert.deepEqual(refusal(await t.exchange(t.mint({ jti: undefined }))), invalid)
  assert.deepEqual(refusal(await t.exchange(t.mint({ repository_id: 555 }))), invalid)
  assert.deepEqual(t.limited, [])
  assert.equal(t.sessions.rows.size, 0)
})

void test("GitHub's keys unavailable is a 503 with Retry-After 30", async () => {
  const t = setup()
  await t.link(DECK)
  const result = await t.exchange(t.refusing('unavailable'))
  assert.deepEqual(refusal(result), {
    status: 503,
    where: 'server',
    message: "GitHub's keys could not be read. Retry shortly.",
  })
  assert.equal((result as { retryAfter?: number }).retryAfter, 30)
})

void test('the rate limit counts per repository id, after the token, and answers 429', async () => {
  const t = setup({ wait: 12 })
  await t.link(DECK)
  const result = await t.exchange(t.mint())
  assert.deepEqual(refusal(result), {
    status: 429,
    where: 'rate',
    message: 'Too many token requests for this repository. Retry in 12 s.',
  })
  assert.equal((result as { retryAfter?: number }).retryAfter, 12)
  assert.deepEqual(t.limited, [REPO_ID])
  assert.equal(t.sessions.rows.size, 0)
})

void test('no linked deck with publishing on is a 403 link', async () => {
  const t = setup()
  await t.link(DECK, { deckId: 'other-deck' })
  assert.deepEqual(refusal(await t.exchange(t.mint())), {
    status: 403,
    where: 'link',
    message:
      'This repository is not linked to the deck demo-deck on Engrami: link it from your author space.',
  })
  // Publishing off: the link is no candidate.
  await t.link(OTHER_DECK)
  await t.links.updateSettings(OTHER_DECK, { publishing: false })
  assert.equal(refusal(await t.exchange(t.mint())).where, 'link')
  assert.equal(t.sessions.rows.size, 0)
})

const NEW_REPOSITORY = {
  status: 403,
  where: 'new_repository',
  message:
    'This repository is not linked to Engrami yet. To publish it, link it from your author space: https://hub.example/en/compte/decks',
}

void test('a repository never linked nor verified-published is a 403 new_repository', async () => {
  const t = setup()
  assert.deepEqual(refusal(await t.exchange(t.mint())), NEW_REPOSITORY)
  // Another repository linked to the same deck id does not make this one known.
  await t.link(DECK, {}, { id: REPO_ID + 1 })
  assert.deepEqual(refusal(await t.exchange(t.mint({ jti: 'j2' }))), NEW_REPOSITORY)
  assert.equal(t.sessions.rows.size, 0)
})

void test('a repository that published verified stays a 403 link after its link is removed', async () => {
  const t = setup()
  await t.link(DECK)
  success(await t.exchange(t.mint()))
  await t.links.remove(DECK)
  assert.equal(refusal(await t.exchange(t.mint({ jti: 'j2' }))).where, 'link')
})

void test('a repository linked then unlinked before any publish is new again', async () => {
  const t = setup()
  await t.link(DECK)
  await t.links.remove(DECK)
  assert.equal(refusal(await t.exchange(t.mint())).where, 'new_repository')
})

void test('a repository known from a verified version stays a 403 link', async () => {
  const t = setup()
  t.links.published.add(REPO_ID)
  assert.equal(refusal(await t.exchange(t.mint())).where, 'link')
})

void test('several candidates with that deck id are a 409 naming the handles', async () => {
  const t = setup()
  await t.link(DECK, { handle: 'octo-author' })
  await t.link(OTHER_DECK, { handle: 'another-author' })
  assert.deepEqual(refusal(await t.exchange(t.mint())), {
    status: 409,
    where: 'deck',
    message:
      "Several Engrami decks use this repository with the id demo-deck: set the Action's deck input to <handle>/demo-deck, one of: another-author, octo-author.",
  })
  assert.equal(t.sessions.rows.size, 0)
})

void test('another repository owner is a 403 owner (first of two failing checks)', async () => {
  const t = setup()
  await t.link(DECK)
  // Owner and event both wrong: the owner's answer, the first in order.
  assert.deepEqual(
    refusal(await t.exchange(t.mint({ repository_owner_id: '2000', event_name: 'schedule' }))),
    {
      status: 403,
      where: 'owner',
      message:
        'The repository changed owner since it was linked: link it again from your author space.',
    },
  )
})

void test('an event other than push or workflow_dispatch is a 403 event', async () => {
  const t = setup()
  await t.link(DECK)
  assert.deepEqual(refusal(await t.exchange(t.mint({ event_name: 'pull_request' }))), {
    status: 403,
    where: 'event',
    message:
      'Only a push or a manual run (workflow_dispatch) can publish; this run is a pull_request.',
  })
  assert.equal(
    success(await t.exchange(t.mint({ event_name: 'workflow_dispatch', jti: 'j2' }))).deck,
    'octo-author/demo-deck',
  )
})

void test('another branch is a 403 branch', async () => {
  const t = setup()
  await t.link(DECK)
  const ref = 'refs/heads/dev'
  const workflow = `octo-author/verbs-deck/.github/workflows/deck.yml@${ref}`
  assert.deepEqual(refusal(await t.exchange(t.mint({ ref, workflow_ref: workflow }))), {
    status: 403,
    where: 'branch',
    message: 'Only the branch main can publish this deck; this run is on refs/heads/dev.',
  })
})

void test('another workflow file is a 403 workflow', async () => {
  const t = setup()
  await t.link(DECK)
  const other = 'octo-author/verbs-deck/.github/workflows/other.yml@refs/heads/main'
  assert.deepEqual(refusal(await t.exchange(t.mint({ workflow_ref: other }))), {
    status: 403,
    where: 'workflow',
    message: 'Only the workflow .github/workflows/deck.yml can publish this deck.',
  })
})

void test('a hidden deck is a 410; a pending deck publishes', async () => {
  const hidden = setup({ status: 'hidden' })
  await hidden.link(DECK)
  assert.deepEqual(refusal(await hidden.exchange(hidden.mint())), {
    status: 410,
    where: 'deck',
    message: 'This deck has been removed from the hub.',
  })
  assert.equal(hidden.sessions.rows.size, 0)

  const pending = setup({ status: 'pending' })
  await pending.link(DECK)
  assert.equal(success(await pending.exchange(pending.mint())).deck, 'octo-author/demo-deck')
})

void test('a jti already used is a 401 oidc, even when its session was revoked', async () => {
  const t = setup()
  await t.link(DECK)
  success(await t.exchange(t.mint({ jti: 'once' })))
  await t.sessions.revokeDeck(DECK)
  assert.deepEqual(refusal(await t.exchange(t.mint({ jti: 'once' }))), {
    status: 401,
    where: 'oidc',
    message: 'This GitHub OIDC token was already used.',
  })
  assert.equal(t.sessions.rows.size, 1)
})

void test('a refused exchange does not use up the jti', async () => {
  const t = setup({ status: 'hidden' })
  await t.link(DECK)
  assert.equal(refusal(await t.exchange(t.mint({ jti: 'kept' }))).status, 410)
  t.links.decks.set(DECK, { deckId: 'demo-deck', handle: 'octo-author', status: 'approved' })
  assert.equal(success(await t.exchange(t.mint({ jti: 'kept' }))).deck, 'octo-author/demo-deck')
})

void test("a success creates one session valid 60 minutes, refreshes the link's name and privacy and its last verified publish", async () => {
  const t = setup()
  await t.link(DECK)
  const body = success(await t.exchange(t.mint({ repository_visibility: 'private' })))
  assert.match(body.token, /^ens_[A-Za-z0-9_-]{43}$/)
  assert.deepEqual(
    { ...body, token: '' },
    {
      token: '',
      expiresAt: '2026-12-29T11:00:00.000Z',
      deck: 'octo-author/demo-deck',
      repository: 'octo-author/verbs-deck',
    },
  )
  assert.equal(t.sessions.rows.size, 1)
  const row = t.sessions.rows.get('jti-1')
  assert.ok(row)
  assert.equal(row.deck, DECK)
  assert.equal(row.tokenHash, sha256(body.token))
  assert.equal(row.expiresAt.toISOString(), '2026-12-29T11:00:00.000Z')
  assert.deepEqual(row.source, {
    repositoryId: REPO_ID,
    repository: 'octo-author/verbs-deck',
    private: true,
    sha: 'a1b2c3d4',
    ref: 'refs/heads/main',
    workflowRef: 'octo-author/verbs-deck/.github/workflows/deck.yml@refs/heads/main',
    runUrl: 'https://github.com/octo-author/verbs-deck/actions/runs/777/attempts/2',
  })
  assert.deepEqual(await t.sessions.byTokenHash(sha256(body.token), T0), {
    deck: DECK,
    source: row.source,
  })
  const link = t.links.links.get(DECK)
  assert.ok(link)
  assert.equal(link.private, true)
  assert.equal(link.lastVerifiedPublishAt?.toISOString(), T0.toISOString())
})

void test('a renamed repository (same ids, new owner/name) is accepted and the link shows the new name', async () => {
  const t = setup()
  await t.link(DECK)
  const body = success(
    await t.exchange(
      t.mint({
        repository: 'octo-renamed/verbs-deck-2',
        workflow_ref: 'octo-renamed/verbs-deck-2/.github/workflows/deck.yml@refs/heads/main',
      }),
    ),
  )
  assert.equal(body.repository, 'octo-renamed/verbs-deck-2')
  const link = t.links.links.get(DECK)
  assert.ok(link)
  assert.equal(link.owner, 'octo-renamed')
  assert.equal(link.name, 'verbs-deck-2')
})

void test('a re-created repository (new id, same name) is a new repository', async () => {
  const t = setup()
  await t.link(DECK)
  assert.equal(
    refusal(await t.exchange(t.mint({ repository_id: String(REPO_ID + 1) }))).where,
    'new_repository',
  )
  assert.equal(t.sessions.rows.size, 0)
})

void test('<handle>/<deck> picks the deck among several candidates', async () => {
  const t = setup()
  await t.link(DECK, { handle: 'octo-author' })
  await t.link(OTHER_DECK, { handle: 'another-author' })
  const body = success(await t.exchange(t.mint(), 'another-author/demo-deck'))
  assert.equal(body.deck, 'another-author/demo-deck')
  assert.equal(t.sessions.rows.get('jti-1')?.deck, OTHER_DECK)
  // A handle with no candidate is not linked, even with a single candidate under another handle.
  assert.deepEqual(refusal(await t.exchange(t.mint({ jti: 'j2' }), 'third-author/demo-deck')), {
    status: 403,
    where: 'link',
    message:
      'This repository is not linked to the deck third-author/demo-deck on Engrami: link it from your author space.',
  })
})

void test('the same OIDC token twice: second refused, first ens_ token unaffected', async () => {
  const t = setup()
  await t.link(DECK)
  const jwt = t.mint()
  const first = success(await t.exchange(jwt))
  assert.deepEqual(refusal(await t.exchange(jwt)), {
    status: 401,
    where: 'oidc',
    message: 'This GitHub OIDC token was already used.',
  })
  assert.equal(t.sessions.rows.size, 1)
  assert.equal((await t.sessions.byTokenHash(sha256(first.token), T0))?.deck, DECK)
})

void test('no log line or answer contains the jwt or the ens_ token', async () => {
  const t = setup()
  await t.link(DECK)
  const jwt = t.mint()
  const answers: ExchangeResult[] = []
  answers.push(await t.exchange(jwt, 'Bad Deck'))
  answers.push(await t.exchange(t.refusing('signature')))
  answers.push(await t.exchange(t.mint({ event_name: 'pull_request' })))
  const ok = await t.exchange(jwt)
  const { token } = success(ok)
  answers.push(await t.exchange(jwt))
  const logged = JSON.stringify(t.logs)
  for (const secret of [jwt, token, sha256(token), 'signed-', 'refused-', 'a1b2c3d4'])
    assert.ok(!logged.includes(secret), `a log line holds ${secret.slice(0, 8)}`)
  const answered = JSON.stringify(answers)
  for (const secret of [jwt, 'ens_', sha256(token)])
    assert.ok(!answered.includes(secret), `an answer holds ${secret.slice(0, 8)}`)
  // The success answer carries the token, and nothing else secret.
  assert.ok(!JSON.stringify(ok).includes(jwt))
  assert.ok(!JSON.stringify(ok).includes(sha256(token)))
  // One line per exchange, with the repository id and the deck at most.
  assert.equal(t.logs.length, 5)
  for (const { data } of t.logs)
    for (const key of Object.keys(data))
      assert.ok(['repositoryId', 'deck', 'status', 'where'].includes(key), key)
})
