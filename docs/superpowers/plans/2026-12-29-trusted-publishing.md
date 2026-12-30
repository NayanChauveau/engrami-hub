# Verified Publishing (Trusted Publishing) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A deck repository linked through the Engrami Hub GitHub App publishes from GitHub Actions
with no secret (a GitHub OIDC token traded for a short-lived `ens_` token), and every version
published that way shows a verified source (repository and commit) on the deck page.

**Architecture:** Hub first (`NayanChauveau/engrami-hub`): a pure claims policy in
`src/modules/decks/domain`, a JWT/JWKS verifier behind a port in `adapters/github/`, an exchange
use case in `application/trusted-publishing.ts` and a JSON route `POST /api/publish-token`; the
existing publish routes accept `ens_` tokens and record provenance on versions. Then the Action and
library (`NayanChauveau/engrami`, `cli/src/engrami/publish.py`, `action/`), then the template
(`NayanChauveau/engrami-template`). The hub ships and deploys before the Action changes, so an
Action that asks for an exchange always finds the route.

**Tech Stack:** Next.js 16 (read `node_modules/next/dist/docs/` before route code), Payload 3 +
Postgres, `node:test` + tsx, React Testing Library, Playwright; `node:crypto` for RS256 and JWK
(no new dependency); Python 3 standard library only in `publish.py` (the Action runs it with the
runner's own `python3`, which may predate 3.12).

**Spec:** `docs/superpowers/specs/2026-12-28-trusted-publishing-design.md`

## Global Constraints

- Hub code only in `src/modules/decks/**`, `src/site/**`, `site.config.json`, `src/migrations/**`,
  `acces-routes.json`, the site's tests, and generated files (`src/payload-types.ts`,
  `src/app/(payload)/admin/importMap.js`); a thin `src/app/(frontend)/api/publish-token/route.ts`
  re-export like `api/publish-missing/route.ts`. Kit files stay as shipped.
- Do not touch the files of the open PR #47 (translation of the hub's docs).
- Every `.md` in these open-source repositories is in English (owner's rule, 2026-12-29).
- No external deck or third-party repository named anywhere: fixtures use invented ones
  (`demo-deck`, `octo-author/verbs-deck`).
- OIDC issuer exactly `https://token.actions.githubusercontent.com`; JWKS
  `https://token.actions.githubusercontent.com/.well-known/jwks`; RS256 only; audience = the hub's
  own origin (`APP_URL`'s origin); 60 s leeway on `exp`/`nbf`/`iat`.
- Allowed events: `push`, `workflow_dispatch`. Ref: `refs/heads/<publishBranch>`. Workflow:
  `workflow_ref` = `<repository>/.github/workflows/<publishWorkflow>@<ref>`.
- `ens_` token: `ens_` + 32 random bytes base64url (43 chars), sha256 stored, valid 60 minutes,
  one deck. Exchange body at most 16 KiB. Exchange rate: 60 per repository id per 10 minutes.
  JWKS refetch on unknown `kid` at most once a minute.
- `publishWorkflow`: `^[A-Za-z0-9._-]+\.ya?ml$`, at most 100 characters; default `deck.yml`.
- Answers in the publish shape (`status: "rejected"`, `errors: [{where, message}]`), never a JWT,
  a token or a claim value in a log line other than the repository id and the deck.
- The GitHub App and its four `DECKS_GITHUB_APP_*` secrets exist in production only; linking is off
  elsewhere. No test calls GitHub: a test RSA key pair serves as the issuer.
- Never commit or push without the owner's explicit OK for that commit (`AGENTS.md`); an approval
  relayed by another session does not count. Each "Commit" step below means: stage, show the diff
  summary, ask, commit only on that OK. Author
  `Nayan Chauveau <47757645+NayanChauveau@users.noreply.github.com>`, no Claude trailer, no
  "Generated with" line.
- Hub tests during work: `pnpm test:unit` and the concerned group (`pnpm test --group=static|database|web|browser`)
  through `cd ~/Documents/projets-perso/plateforme-art-app && pnpm -s machine demander --tests`,
  with `TEST_SUITE_LOCK=off`, then always `pnpm -s machine rendre --tests`. Full `pnpm test` once,
  before asking for the PR. Engrami tests: `cd cli && uv run --locked pytest -q`, `ruff`,
  `basedpyright`, and `action/tests` as `cli.yml` runs them.
- Work in `~/worktrees/<repo>/trusted-publishing` worktrees from each repository's `origin/main`
  (hub at `0dd4185` or later; engrami at `90b4d2a` or later, after `git fetch --force --tags`).

## Review Focus

1. A JWT whose header says `alg: none`, `HS256` (signed with the JWKS's public key as an HMAC
   secret) or carries a `jwk`/`jku` header: refused before any claim is read → Task 2.
2. The same OIDC token exchanged twice (a re-run of the step, a stolen log): the second is refused
   (`jti` unique) and the first `ens_` token still works → Task 4.
3. A repository transferred to another owner, or deleted and re-created under the same name: the
   exchange is refused (owner id / repository id) even though `owner/name` matches → Task 4.
4. The author unlinks, or turns publishing off, while an `ens_` token is still valid and a large
   publish is mid-run: the next request with that token is 401 → Task 5.
5. A verified re-run with unchanged content on a version that already has a `source` from an
   earlier commit: the first source stays; an `enk_` publish never writes `source` → Task 5.

---

## Part 1 — Hub (`NayanChauveau/engrami-hub`)

### Task 1: Claims policy and the `ens_` token

**Files:**
- Create: `src/modules/decks/domain/trusted-publishing.ts`
- Modify: `src/modules/decks/domain/token.ts` (prefix parameter for `newPublishToken`)
- Test: `tests/decks.trusted-publishing-domain.test.ts`

**Interfaces:**
- Produces:
  - `type GithubClaims = { repository: string; repositoryId: number; repositoryOwnerId: number; eventName: string; ref: string; workflowRef: string; sha: string; runId: string; runAttempt: string; jti: string; visibility: 'public' | 'private' | 'internal' }`
  - `parseClaims(payload: unknown): GithubClaims | null` (GitHub sends the ids as numeric strings;
    `null` on any missing or ill-typed claim)
  - `type PublishPolicy = { repositoryId: number; ownerId: number; publishBranch: string; publishWorkflow: string }`
  - `type PolicyRefusal = 'owner' | 'event' | 'branch' | 'workflow'`
  - `checkPolicy(claims: GithubClaims, policy: PublishPolicy): PolicyRefusal | null` (repository
    id is matched by the lookup, Task 4; checked here again as `owner` never passes a mismatch)
  - `isWorkflowFileName(name: string): boolean`
  - `type Provenance = { repositoryId: number; repository: string; private: boolean; sha: string; ref: string; workflowRef: string; runUrl: string }`
  - `provenanceOf(claims: GithubClaims): Provenance` (`runUrl` =
    `https://github.com/<repository>/actions/runs/<runId>/attempts/<runAttempt>`; `private` =
    `visibility !== 'public'`)
  - `SESSION_TOKEN_PREFIX = 'ens_'`, `isSessionTokenFormat(token: string): boolean`,
    `newPublishToken(random, hash, prefix = TOKEN_PREFIX)`

- [ ] **Step 1: Write the failing tests**

```ts
test('checkPolicy accepts a push on the branch through the workflow', () => {
  assert.equal(checkPolicy(claims(), policy()), null)
})
test('checkPolicy refuses another owner id', () =>
  assert.equal(checkPolicy(claims({ repositoryOwnerId: 99 }), policy()), 'owner'))
for (const eventName of ['pull_request', 'pull_request_target', 'schedule', 'release'])
  test(`checkPolicy refuses ${eventName}`, () =>
    assert.equal(checkPolicy(claims({ eventName }), policy()), 'event'))
test('checkPolicy accepts workflow_dispatch', () =>
  assert.equal(checkPolicy(claims({ eventName: 'workflow_dispatch' }), policy()), null))
test('checkPolicy refuses a tag and another branch', () => {
  assert.equal(checkPolicy(claims({ ref: 'refs/tags/v1' }), policy()), 'branch')
  assert.equal(checkPolicy(claims({ ref: 'refs/heads/dev' }), policy()), 'branch')
})
test('checkPolicy refuses another workflow file or a workflow at another ref', () => {
  assert.equal(checkPolicy(claims({ workflowRef: 'octo-author/verbs-deck/.github/workflows/other.yml@refs/heads/main' }), policy()), 'workflow')
  assert.equal(checkPolicy(claims({ workflowRef: 'octo-author/verbs-deck/.github/workflows/deck.yml@refs/heads/dev' }), policy()), 'workflow')
})
test('checkPolicy compares the workflow path after a renamed repository', () =>
  assert.equal(checkPolicy(claims({ repository: 'octo-author/renamed', workflowRef: 'octo-author/renamed/.github/workflows/deck.yml@refs/heads/main' }), policy()), null))
test('parseClaims reads numeric strings and refuses a missing claim', () => {
  assert.equal(parseClaims(rawClaims())?.repositoryId, 123)
  assert.equal(parseClaims({ ...rawClaims(), repository_owner_id: undefined }), null)
})
test('isWorkflowFileName', () => {
  for (const ok of ['deck.yml', 'publish-deck.yaml']) assert.ok(isWorkflowFileName(ok))
  for (const bad of ['deck', '../deck.yml', 'a/deck.yml', 'deck.yml ', '']) assert.ok(!isWorkflowFileName(bad))
})
test('provenanceOf builds the run URL and the privacy', () => {
  assert.equal(provenanceOf(claims()).runUrl, 'https://github.com/octo-author/verbs-deck/actions/runs/42/attempts/1')
  assert.equal(provenanceOf(claims({ visibility: 'internal' })).private, true)
})
test('session tokens have their own prefix', () => {
  const { token } = newPublishToken(random, hash, SESSION_TOKEN_PREFIX)
  assert.ok(isSessionTokenFormat(token) && !isPublishTokenFormat(token))
})
```

(`claims()` and `policy()` are local builders: repository `octo-author/verbs-deck`, id 123, owner
id 7, push on `refs/heads/main`, workflow `deck.yml`, run 42 attempt 1.)

- [ ] **Step 2: Run, expect FAIL** — `pnpm test:unit` (module not found).
- [ ] **Step 3: Implement** the functions above in `domain/trusted-publishing.ts` (no runtime
  import) and the prefix parameter in `token.ts`; `isPublishTokenFormat` stays `enk_` only.
- [ ] **Step 4: Run, expect PASS** — `pnpm test:unit`.
- [ ] **Step 5: Commit** (after the owner's OK) — `feat(decks): claims policy for verified publishing`.

### Task 2: OIDC verifier (JWT + JWKS)

**Files:**
- Create: `src/modules/decks/adapters/github/oidc.ts`
- Modify: `src/modules/decks/application/ports.ts` (the port)
- Test: `tests/decks.oidc-verifier.test.ts`

**Interfaces:**
- Produces (port, in `ports.ts`):
  `interface OidcVerifier { verify(jwt: string): Promise<{ ok: true; payload: unknown } | { ok: false; reason: 'malformed' | 'signature' | 'issuer' | 'audience' | 'expired' | 'unavailable' }> }`
- Produces (adapter): `githubOidcVerifier(options: { audience: string; fetchJwks: () => Promise<unknown>; now: () => number }): OidcVerifier`
  — keys cached by `kid`; an unknown `kid` refetches once, never more than once per 60 s; JWKS
  fetch failure with no cached key is `unavailable` (the route answers 503).

- [ ] **Step 1: Write the failing tests** with a key pair from `generateKeyPairSync('rsa', { modulusLength: 2048 })` exported as JWK, and a local `sign(header, payload, key)`:

```ts
test('accepts a token signed by a JWKS key, for the audience, in time', async () => {
  assert.deepEqual((await verifier().verify(sign(goodHeader, goodPayload))).ok, true)
})
test('refuses alg none, HS256 and a header jwk', async () => {
  for (const header of [{ alg: 'none', kid }, { alg: 'HS256', kid }, { alg: 'RS256', kid, jwk: publicJwk }])
    assert.equal((await verifier().verify(sign(header, goodPayload))).ok, false)
})
test('refuses another issuer, another audience, an expired token, a future nbf', async () => { /* reason issuer, audience, expired, expired */ })
test('allows 60 s of clock skew and not 61', async () => { /* exp = now - 60 ok, now - 61 expired */ })
test('refetches the JWKS once on an unknown kid, then waits a minute', async () => {
  // two tokens with unknown kids within 60 s: fetchJwks called twice in all (initial + one refetch)
})
test('an unreachable JWKS with no cached key is unavailable', async () => { /* reason 'unavailable' */ })
test('a malformed token (two parts, bad base64, non-JSON) is malformed', async () => {})
```

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** with `createPublicKey({ key: jwk, format: 'jwk' })` and
  `verify('RSA-SHA256', data, key, signature)`; the header must be exactly `alg: 'RS256'` and a
  known `kid`, and any `jwk`, `jku`, `x5u`, `x5c` header refuses. `iss`, `aud` (string or array
  containing the audience), `exp`, `nbf`, `iat` checked here; the rest of the claims is Task 1's.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** (after the owner's OK) — `feat(decks): GitHub OIDC token verifier`.

### Task 3: Storage — link settings, publish sessions, version source

**Files:**
- Modify: `src/modules/decks/adapters/payload/DeckGithubLinks.ts` (fields `suggestions`
  checkbox, `publishing` checkbox, `publishBranch` text, `publishWorkflow` text,
  `lastVerifiedPublishAt` date)
- Create: `src/modules/decks/adapters/payload/DeckPublishSessions.ts` (slug
  `deck-publish-sessions`: `deck` relationship, `tokenHash` text unique, `jti` text unique,
  `expiresAt` date, `source` group with the `Provenance` fields; read admin only, no API writes)
- Modify: `src/modules/decks/adapters/payload/Versions.ts` (optional `source` group, `Provenance`
  fields)
- Modify: `src/modules/decks/adapters/payload/github-links-store.ts`, create
  `src/modules/decks/adapters/payload/publish-sessions-store.ts`, modify `publish-store.ts`
- Modify: `src/modules/decks/application/github-links.ts` (`DeckLink` gains the settings; `save`
  keeps settings when the repository id is unchanged, resets them otherwise)
- Modify: `src/modules/decks/adapters/payload/account-deletion.ts` (delete the account's sessions)
- Create: `src/migrations/<timestamp>_trusted_publishing.ts` (+ `.json`), via
  `scripts/migration-create.mjs`; existing links: `publishing` false, `suggestions` true,
  `publishBranch` = `defaultBranch`, `publishWorkflow` = `'deck.yml'`
- Modify: `src/modules/decks/module.ts` (register the collection)
- Test: `tests/decks.trusted-publishing.integration.ts` (database group), extend
  `tests/decks.github-links.test.ts`

**Interfaces:**
- Produces (`application/github-links.ts`):
  `type PublishSettings = { publishing: boolean; suggestions: boolean; publishBranch: string; publishWorkflow: string; lastVerifiedPublishAt: Date | null }`;
  `DeckLink` = previous fields `& PublishSettings`.
  `GithubLinksStore` gains `publishCandidates(repositoryId: number, deckId: string): Promise<Array<{ deck: RecordId; handle: string; status: DeckStatus; link: DeckLink }>>`
  (links with `publishing` on), `updateSettings(deck: RecordId, settings: Partial<Omit<PublishSettings, 'lastVerifiedPublishAt'>>): Promise<void>`,
  `verifiedPublish(deck: RecordId, at: Date, seen: { owner: string; name: string; private: boolean }): Promise<void>`.
- Produces (`application/ports.ts`):
  `interface PublishSessionsStore { create(row: { deck: RecordId; tokenHash: string; jti: string; expiresAt: Date; source: Provenance }): Promise<'created' | 'jti_used'>; byTokenHash(hash: string, at: Date): Promise<{ deck: RecordId; source: Provenance } | null>; revokeDeck(deck: RecordId): Promise<void>; purgeExpired(at: Date): Promise<number> }`
  (`byTokenHash` returns null when expired).
- Produces (`PublishStore` in `application/publish.ts`): `NewVersion.source?: Provenance`;
  `attachSource(version: RecordId, source: Provenance): Promise<boolean>` (writes only where
  `source` is empty; true when written); `PublishedEdition.latest` gains `hasSource: boolean`.

- [ ] **Step 1: Write the failing tests** (integration, real Postgres):
  `migrated existing links keep suggestions on and publishing off with the default branch`;
  `relinking the same repository keeps the settings; another repository resets them`;
  `publishCandidates lists only publishing links of that repository id and deck id`;
  `a second session with the same jti is jti_used`;
  `byTokenHash ignores an expired session`; `revokeDeck removes the deck's sessions`;
  `attachSource writes once and never over an existing source`;
  `deleting an account removes its publish sessions`.
- [ ] **Step 2: Run, expect FAIL** — `pnpm test --group=database` (through the gate).
- [ ] **Step 3: Implement** collections, stores, migration; regenerate `src/payload-types.ts`.
  `remove(deck)` of the links store also calls `revokeDeck`. Expired sessions are purged by the
  module's existing periodic job (next to the suggestions retention).
- [ ] **Step 4: Run, expect PASS** — `pnpm test --group=database`; `pnpm test:unit`.
- [ ] **Step 5: Commit** (after the owner's OK) — `feat(decks): storage for verified publishing`.

### Task 4: The exchange use case

**Files:**
- Create: `src/modules/decks/application/trusted-publishing.ts`
- Modify: `src/modules/decks/composition.ts`, `src/modules/decks/server.ts`
- Test: `tests/decks.trusted-publishing.test.ts`

**Interfaces:**
- Consumes: Task 1 (`parseClaims`, `checkPolicy`, `provenanceOf`, `newPublishToken`), Task 2
  (`OidcVerifier`), Task 3 (`GithubLinksStore.publishCandidates`, `verifiedPublish`,
  `PublishSessionsStore.create`).
- Produces:
  `exchangeOidcToken(deps: TrustedPublishingDeps, input: { oidc: unknown; deck: unknown }): Promise<ExchangeResult>`
  with `type ExchangeResult = { httpStatus: 200; body: { token: string; expiresAt: string; deck: string; repository: string } } | PublishResult`
  (refusals reuse `refused` from `application/publish.ts`); `TrustedPublishingDeps = { verifier: OidcVerifier; links: GithubLinksStore; sessions: PublishSessionsStore; random; hash; clock: () => Date; rateLimit: (repositoryId: number) => number | null }`.
  `server.ts` exports `exchangePublishToken(payload: Payload, input)`.

Order and answers (copy the messages exactly):

| Check | Status | `where` | Message |
| --- | --- | --- | --- |
| `oidc`/`deck` not strings, `deck` not `<deck-id>` or `<handle>/<deck-id>` | 400 | `request` | `Send {"oidc": "<GitHub OIDC token>", "deck": "<deck id>"}.` |
| verifier not ok (except unavailable) or claims unparsable | 401 | `oidc` | `Invalid GitHub OIDC token.` |
| verifier `unavailable` | 503 | `server` | `GitHub's keys could not be read. Retry shortly.` (Retry-After 30) |
| rate limit (per repository id) | 429 | `rate` | `Too many token requests for this repository. Retry in <n> s.` |
| no candidate | 403 | `link` | `This repository is not linked to the deck <deck> on Engrami: link it from your author space.` |
| several candidates | 409 | `deck` | `Several Engrami decks use this repository with the id <deck>: set the Action's deck input to <handle>/<deck>, one of: <handles>.` |
| `owner` | 403 | `owner` | `The repository changed owner since it was linked: link it again from your author space.` |
| `event` | 403 | `event` | `Only a push or a manual run (workflow_dispatch) can publish; this run is a <event_name>.` |
| `branch` | 403 | `branch` | `Only the branch <publishBranch> can publish this deck; this run is on <ref>.` |
| `workflow` | 403 | `workflow` | `Only the workflow .github/workflows/<publishWorkflow> can publish this deck.` |
| hidden deck | 410 | `deck` | `This deck has been removed from the hub.` |
| `jti` already used | 401 | `oidc` | `This GitHub OIDC token was already used.` |

The exchange reaches the "not linked" row with `where: "link"`: the Action falls back on any
refusal anyway (Task 10), so no special code is needed for it.

- [ ] **Step 1: Write the failing tests** (in-memory stores, a fake verifier returning payloads):
  one test per row of the table, in the table's order (a token failing two checks gets the first
  one's answer); plus
  `a success creates one session valid 60 minutes, refreshes the link's name and privacy and its last verified publish`;
  `a renamed repository (same ids, new owner/name) is accepted and the link shows the new name`;
  `a re-created repository (new id, same name) is not linked`;
  `<handle>/<deck> picks the deck among several candidates`;
  `the same OIDC token twice: second refused, first ens_ token unaffected`;
  `no log line or answer contains the jwt or the ens_ token` (capture `logger`).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** `exchangeOidcToken`; wire it in `composition.ts` with
  `githubOidcVerifier({ audience: new URL(APP_URL).origin, fetchJwks, now })` (`fetchJwks`: plain
  `fetch` of the JWKS URL, 5 s timeout, `redirect: 'error'`) and a `windowRateLimiter({ limit: 60, windowMs: 600_000 })` keyed by repository id.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** (after the owner's OK) — `feat(decks): trade a GitHub OIDC token for a publish token`.

### Task 5: Publish routes accept `ens_`, versions record their source

**Files:**
- Modify: `src/modules/decks/application/decks.ts` (`findDeckByToken`),
  `src/modules/decks/application/publish.ts` (`admitPublisher`, `publishEdition`),
  `src/modules/decks/application/media.ts` (follows `admitPublisher`'s new shape)
- Test: extend `tests/decks.publish.test.ts`, `tests/decks.media.test.ts`

**Interfaces:**
- Consumes: Task 3 (`PublishSessionsStore.byTokenHash`, `GithubLinksStore.forDeck`,
  `PublishStore.attachSource`, `NewVersion.source`, `latest.hasSource`).
- Produces: `findDeckByToken(deps, token): Promise<{ deck: Deck; source: Provenance | null } | null>`
  — `enk_`: as today, `source: null`; `ens_`: the session's deck and source, only while unexpired
  and while the deck's link exists with `publishing` on. `admitPublisher` returns
  `{ deck, source }`; it records the token's last use for `enk_` only.

- [ ] **Step 1: Write the failing tests:**
  `an ens_ token publishes and the version carries its source`;
  `an enk_ publish records no source`;
  `an unchanged verified publish adds the source to a latest version that has none`;
  `an already_published verified re-run adds the source to that version when it has none`;
  `a verified publish never replaces an existing source`;
  `an ens_ token stops working once its deck is unlinked or publishing is turned off`;
  `an expired ens_ token is 401 Invalid or revoked publish token.`;
  `publish-missing and publish-media accept an ens_ token`;
  `an ens_ token does not change the deck token's last use`.
- [ ] **Step 2: Run, expect FAIL** — `pnpm test:unit`.
- [ ] **Step 3: Implement.** In `publishEdition`, the `unchanged` branch and `versionTaken`'s
  `already_published` branch call `attachSource` when the request has a `source` and the version
  has none; `record` receives `source`.
- [ ] **Step 4: Run, expect PASS** — `pnpm test:unit`, then `pnpm test --group=database`.
- [ ] **Step 5: Commit** (after the owner's OK) — `feat(decks): publish with a verified token and record the source`.

### Task 6: Route `POST /api/publish-token`

**Files:**
- Create: `src/modules/decks/adapters/http/publish-token-route.ts`,
  `src/app/(frontend)/api/publish-token/route.ts` (re-export only)
- Modify: `acces-routes.json` (entry `"POST /api/publish-token": "jeton OIDC de GitHub vérifié par exchangePublishToken (signature, audience, dépôt relié) ; corps JSON borné à 16 Kio"`, same language as its neighbours), `site.config.json` if the route list for maintenance or stage access needs it (as `publish-missing`)
- Test: `tests/decks.publish-token-route.test.ts`, extend `tests/decks.http.ts` (web group)

**Interfaces:**
- Consumes: Task 4 (`exchangePublishToken`), `headers`/`serverError` of `publish-route.ts`.
- Produces: `POST` handler; JSON body read with a 16 KiB bound (413 above, 415 for a non-JSON
  `Content-Type`, 400 for unparsable JSON); answers with `headers()` (no cache), `Retry-After` on
  429/503; not subject to maintenance, like the publish routes.

- [ ] **Step 1: Write the failing tests:** `answers 413 past 16 KiB without parsing`;
  `answers 415 for text/plain`; `answers 400 for invalid JSON`; `passes oidc and deck through and
  returns the use case's status and body`; `a thrown error is a 500 with the server message and no
  stack`; web group: `POST /api/publish-token on the production build answers 401 for a bad token
  and carries no-store`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** following `media-routes.ts`'s `publishMissingPOST`.
- [ ] **Step 4: Run, expect PASS** — `pnpm test:unit`, `pnpm test --group=web`.
- [ ] **Step 5: Commit** (after the owner's OK) — `feat(decks): POST /api/publish-token`.

### Task 7: Author space — GitHub repository section, token on demand

**Files:**
- Modify: `src/modules/decks/ui/SuggestionsLinkSection.tsx` → rename to
  `ui/RepositorySection.tsx` (link states, publishing switch, branch and workflow fields,
  suggestions checkbox, unlink with its confirmation), `ui/AuthorDeckView.tsx`,
  `ui/AuthorDeckPage.tsx`, `ui/TokenPanel.tsx` ("Publish outside GitHub": none / active / revoked,
  "Create a token"), `ui/NewDeckForm.tsx`, `ui/NewDeckDialog.tsx` (no token reveal after creation),
  `ui/AuthorDecksView.tsx` (mark on decks whose latest version is unverified), `ui/actions.ts`,
  `ui/results.ts`, `messages.ts` (FR and EN)
- Modify: `src/modules/decks/application/decks.ts` (`createDeck` creates the deck with no token
  hash and returns `{ deck }`; `regenerateToken` doubles as "Create a token"),
  `application/github-links.ts` (use case `updateSettings(customer, deck, settings)`, ownership as
  `unlink`; `publishBranch` 1–255 characters without spaces, `publishWorkflow` per
  `isWorkflowFileName`), `application/card-suggestions.ts` (suggestions require
  `link.suggestions`), `ui/DeckView.tsx` (the "Suggest a fix" link follows `suggestions`)
- Test: `tests/decks.github-links.ui.test.tsx`, `tests/decks.ui.test.tsx`,
  `tests/decks.github-links.test.ts`, `tests/decks.card-suggestions.test.ts`

**Interfaces:**
- Consumes: Task 3 (`DeckLink` with `PublishSettings`, `updateSettings`).
New links (one button, "Link the GitHub repository") start with `publishing` on and `suggestions`
off: receiving issues stays an explicit choice, the checkbox shown right after linking **(my call,
replaces the spec's two entry points: the section is now one)**. The unlinked deck page keeps
Suggest a fix's invitation, which leads to this section.

- Produces: server action `updateRepositorySettings(deckId: string, settings: { publishing?: boolean; suggestions?: boolean; publishBranch?: string; publishWorkflow?: string }): Promise<GithubSettingsResult>`.

Copy (EN; FR equivalents in `messages.ts`): "GitHub repository"; "Link this deck to its GitHub
repository to publish without a token and show a verified source"; "Link the GitHub repository";
"Publishing from GitHub"; "Branch"; "Workflow file"; "No verified publish yet: add
`id-token: write` to the publish job" with the template's `publish` job snippet (Task 12); "Last
verified publish: <date>"; "Receive learners' suggestions"; "Unlink"; confirmation "Unlink the
repository? Publishing from GitHub stops at once, and learners can no longer send suggestions.";
"Publish outside GitHub"; "Create a token"; hint when a token is active and the deck published
verified: "This deck publishes from GitHub without a token: you can revoke this one and delete the
ENGRAMI_TOKEN secret."

- [ ] **Step 1: Write the failing tests:** each link state renders its controls; the switch and
  fields call the action and show its validation errors (`publishWorkflow` "deck" refused);
  creating a deck shows no token; "Create a token" reveals one once; the hint shows only with an
  active token and a verified publish; the suggestions button is absent when `suggestions` is off;
  a suggestion to a deck whose link has `suggestions` off is refused.
- [ ] **Step 2: Run, expect FAIL** — `pnpm test:unit`.
- [ ] **Step 3: Implement.** Kit `Button`, `theme.css` tokens, 44 px controls
  (`tests/design-system-no-hand-values.test.ts` stays green).
- [ ] **Step 4: Run, expect PASS** — `pnpm test:unit`, then `pnpm test --group=browser` for the
  author-space journeys already covered by the Suggest a fix fake GitHub.
- [ ] **Step 5: Commit** (after the owner's OK) — `feat(decks): repository section and tokens on demand`.

### Task 8: Public deck page and review list

**Files:**
- Modify: `src/modules/decks/application/catalogue.ts` and
  `adapters/payload/catalogue-store.ts` (each version of the deck page carries
  `source: Provenance | null`; privacy is the one recorded in it), `ui/DeckView.tsx`, `catalogue-messages.ts`,
  `admin/PendingDecks.tsx` and `application/review.ts` (per edition: verified source or
  "unverified source")
- Test: `tests/decks.page.ui.test.tsx`, `tests/decks.review.test.ts`

**Interfaces:**
- Consumes: Task 5 (versions with `source`).
- Produces: `issuesURL(source: Provenance | null): string | null` replaces the homepage-based
  one; `sourceURL` renamed `websiteURL(homepage)`.

- [ ] **Step 1: Write the failing tests:**
  `a verified latest version shows Verified source, owner/name and commit abc1234 with their links`;
  `a private verified source shows private repository and no links`;
  `an unverified deck shows its https homepage as Deck website with rel nofollow ugc, never Source, and no Issues link`;
  `a github.com homepage on an unverified deck gives no Issues link`;
  `the version history marks verified versions with their short commit`;
  `the review list shows the verified source or unverified source per edition`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** The source shown is the one recorded on the version.
- [ ] **Step 4: Run, expect PASS** — `pnpm test:unit`, `pnpm test --group=browser` (axe and 390 px
  on the deck page).
- [ ] **Step 5: Commit** (after the owner's OK) — `feat(decks): verified source on the deck page`.

### Task 9 (hub wrap-up): full suite and PR

- [ ] Full `pnpm test` once, through the gate; fix what fails.
- [ ] Ask the owner for the PR (title `feat(decks): verified publishing from GitHub, without a token`),
  with the spec and this plan in it. The hub deploys on merge; Part 2 waits for that deploy.

## Part 2 — Action and library (`NayanChauveau/engrami`)

### Task 10: OIDC in `engrami.publish` and the Action

**Files:**
- Modify: `cli/src/engrami/publish.py` (`main_from_env`, `publish_dist`, new helpers),
  `action/action.yml` (input `deck`, env `ENGRAMI_DECK`; `hub-url` description), `action/publish.py`
  (docstring), `action/README.md`
- Test: `action/tests/test_publish.py`, `cli/tests/test_publish_cli.py`

**Interfaces:**
- Produces (Python):
  - `oidc_available(env: Mapping[str, str]) -> bool` (both `ACTIONS_ID_TOKEN_REQUEST_URL` and
    `ACTIONS_ID_TOKEN_REQUEST_TOKEN` set)
  - `request_oidc_token(env, audience: str) -> str` (GET `<URL>&audience=<quoted audience>` with
    `Authorization: Bearer <REQUEST_TOKEN>`, JSON `{"value": "<jwt>"}`; no redirects)
  - `deck_id_of(editions: list[Path]) -> str | None` (`deck.id` of every `deck.json`; `None` when
    they disagree or one is unreadable)
  - `exchange(base: str, jwt: str, deck: str) -> tuple[int, dict | None]` (POST
    `/api/publish-token` JSON, no `Authorization`, retries 429/503 as `send` does)
  - `acquire_token(env, base: str, editions: list[Path], reporter: Reporter) -> str | None`

`acquire_token` decides (the hub's origin is `scheme://host[:port]` of `hub-url`):

1. OIDC available → request a token for the audience = hub origin, exchange it with
   `ENGRAMI_DECK` or `deck_id_of(editions)`. 200 → `::add-mask::<ens_ token>`, print
   `Publishing <deck> as verified from <repository>`, return the `ens_` token. Any refusal (or the
   OIDC request failing) with `ENGRAMI_TOKEN` set → `::warning::Publishing with ENGRAMI_TOKEN: <the
   hub's messages>` and return `ENGRAMI_TOKEN`. Any refusal without it → report the hub's errors,
   return `None`.
2. No OIDC, `ENGRAMI_TOKEN` set → return it; when running in GitHub Actions
   (`GITHUB_ACTIONS=true`) add `::notice::Link this repository on Engrami and grant id-token: write
   to publish without a token.`
3. Neither → error `No credentials to publish: link this repository on Engrami and grant the
   publish job id-token: write, or set ENGRAMI_TOKEN.`, return `None`.

The JWT, the OIDC request token and both publish tokens are never printed (beyond the mask).

- [ ] **Step 1: Write the failing tests** against the fake hub (it gains a GET route for the fake
  OIDC endpoint and `/api/publish-token`):
  `test_oidc_exchange_then_publish_with_ens_token` (Authorization of every publish request is the
  `ens_` token; the exchange request has no Authorization header; audience is the hub origin);
  `test_exchange_refused_falls_back_to_engrami_token_with_warning`;
  `test_exchange_refused_without_token_fails_with_hub_errors`;
  `test_no_oidc_uses_token_with_notice_in_actions`;
  `test_no_credentials_fails_with_guidance`;
  `test_deck_input_is_sent_as_is`;
  `test_editions_with_different_deck_ids_fail_before_exchange` (without `ENGRAMI_DECK`);
  `test_exchange_retries_429_after_retry_after`;
  `test_no_secret_in_output` (stdout and stderr contain neither the JWT, the request token, nor any
  publish token);
  `test_cli_publish_without_token_outside_actions_fails_as_before` (the CLI's message).
- [ ] **Step 2: Run, expect FAIL** — `cd cli && uv run --locked pytest -q` and the Action tests.
- [ ] **Step 3: Implement**; `ENGRAMI_TOKEN` is no longer required up front in `main_from_env` and
  `publish_dist` (the check moves into `acquire_token`).
- [ ] **Step 4: Run, expect PASS** — pytest, `ruff check`, `ruff format --check`, `basedpyright`.
- [ ] **Step 5: Commit** (after the owner's OK) — `feat(action): publish with a GitHub OIDC token, ENGRAMI_TOKEN as fallback`.

### Task 11: Docs

**Files:**
- Modify: `docs/publish-to-the-hub.md`, `action/README.md`, the library's changelog if it has one
- Test: none (prose); `ruff` untouched

- [ ] **Step 1: Rewrite** per the spec's "The docs" section: one-time setup without a secret
  (account, handle, deck, "Link the GitHub repository", `ENGRAMI_HUB_URL`, push); a "Verified
  publishing" section (checks, renames, transfers, forks and pull requests, the `deck` input,
  branch protection advice); "Publishing without GitHub Actions" with a token created on demand;
  the exchange in the limits table; revoking the token means verified only. No real deck or
  third-party repository named.
- [ ] **Step 2: Commit** (after the owner's OK) — `docs: verified publishing without a token`.
- [ ] **Step 3: PR** (after the owner's OK), once the hub change is deployed. The owner moves the
  `action/v0` tag after merge if that is how releases ship; the plan does not.

## Part 3 — Template (`NayanChauveau/engrami-template`)

### Task 12: A separate `publish` job

**Files:**
- Modify: `.github/workflows/deck.yml`, `README.md`

- [ ] **Step 1:** Remove the publish step and `HAS_HUB_TOKEN` from `build`; add the `publish` job
  exactly as in the spec ("The template"): `needs: build`, same `if` without the token test,
  `permissions: contents: read, id-token: write`, `download-artifact` then the Action with
  `ENGRAMI_TOKEN: ${{ secrets.ENGRAMI_TOKEN }}` kept for not-yet-linked repositories.
  The workflow-level `permissions` stay `contents: read`; `publish-dist` unchanged.
- [ ] **Step 2: Verify** with `actionlint` if available, and by reading: no step of `build` has
  `id-token`; the `publish` job runs no `checkout`.
- [ ] **Step 3:** README: link the repository on Engrami, set `ENGRAMI_HUB_URL`, push; the token
  only for publishing outside GitHub.
- [ ] **Step 4: Commit and PR** (after the owner's OK), after Part 2 is merged.

## What waits for the owner

- Each commit and each PR, in each of the three repositories.
- The order of merges: hub (deploys), then engrami, then template.
- Whether the `action/v0` tag moves to the new Action, and when (it is how existing repositories
  pick up the fallback logic; nothing breaks if it does not move).
- After the hub ships, the owner links his own decks' repositories and re-runs their workflows:
  until then those deck pages show no Source and no Issues link (the owner's option A).
