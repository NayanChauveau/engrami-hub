# Deck statistics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Count each deck's installs, updates and daily checks from the add-on's `deck.json` requests without storing anything personal. Show the follower count publicly. Give the author a « Statistiques » section with totals, the reviews' average and a 12-week chart. Make the add-on say what each fetch is for.

**Architecture:** The pure rules (which metric a request is, UTC days, Monday weeks) go in `domain/stats.ts`. The serving use case reports one count per counted `deck.json` request through a port (`ServeDeps.count`). That port is an in-process counter (`adapters/stats/counter.ts`), flushed every 60 s into a new Payload collection `deck-stats` with one `INSERT … ON CONFLICT DO UPDATE`. A nightly Payload job snapshots follows per edition. Public follower counts are read through the catalogue store, next to the ratings aggregate the reviews feature added. The author's figures come from a new `StatsStore` port and the existing ratings summary (`RatingsStore.summary`), aggregated in `application/stats.ts`. The add-on sends `X-Engrami-Fetch`, and the hub works without it.

**Tech Stack:** Hub: Next.js 16, Payload 3.90.2 (postgres adapter, drizzle `sql`), React server components, Tailwind tokens, `node:test` + Testing Library, Playwright. Add-on: Python 3.13, uv, pytest, ruff, basedpyright.

**Spec:** `docs/superpowers/specs/2026-12-24-deck-stats-design.md` (this plan: `docs/superpowers/plans/2026-12-24-deck-stats.md`).

## Global Constraints

- Counted metrics, per `deck.json` request answered **200 or 304**, with `User-Agent` exactly `Engrami` (`sources.py` `USER_AGENT`):
  - `install`: `X-Engrami-Fetch: install` (add-on `_fetch_and_add`, `_fetch_follow`).
  - `update`: `X-Engrami-Fetch: update` (`_fetch_for_review`).
  - Not counted: `X-Engrami-Fetch: apply` (`download_update`).
  - `check`: `X-Engrami-Fetch: check`, or no header **with** `If-None-Match` (`_check_one`).
  - `unknown`: no header and no `If-None-Match`.
- Not counted: media files, `index.json`, `HEAD` requests, hidden decks (410), unknown decks, editions or files (404), any other user agent. Pending decks are counted.
- Days are UTC dates (`YYYY-MM-DD`). Weeks start on Monday (UTC).
- Nothing identifying is stored: no IP address, user-agent string, token or account in `deck-stats` or in the counter. A request never writes to the database.
- `deck-stats`: unique (`deck`, `edition`, `day`, `metric`). `metric` is one of `install | update | unknown | check | follows`. Rows are kept indefinitely.
- Flush: every 60 s (`DECK_STATS_FLUSH_MS`, default `60000`), and on SIGTERM/SIGINT when possible. All keys go in one `INSERT … ON CONFLICT DO UPDATE SET count = deck_stats.count + excluded.count`. A failed flush keeps its counts for the next one and logs a warning.
- Follows snapshot: a nightly job at `30 3 * * *` (UTC) writes each edition's follow count as metric `follows` for that day. It replaces that day's value and does not add to it.
- Public follower count = the number of distinct accounts that follow at least one edition of the deck. It is read live, never from `deck-stats`. It is shown from 1: « 1 suivi » / « N suivis », « 1 follower » / « N followers ». Nothing is shown at 0. It appears on the deck page, the catalogue and the homepage's recent decks.
- Installs and active installs are never public. Active installs are always labelled as an estimate (« estimation »). `unknown` is shown separately (« Version inconnue de l'extension ») and never added to installs.
- Deleting an account still deletes its follows (`account-deletion.ts`, unchanged). Its ratings stay, as the reviews feature decided.
- The hub must not depend on the new add-on version: without the header, the fallback rule above applies.
- Production runs one web container, and two overlap briefly during a deploy. Several counters add up correctly. The snapshot is idempotent.
- Colours: no literal colour outside `src/styles/theme.css` (`tests/theme-contrast.test.ts`). The chart uses the `chart-*` tokens (`stroke-chart-1` etc.).
- Every visible text exists in FR and EN (`catalogue-messages.ts`, `messages.ts`). In French the add-on is « l'extension ».
- No text, comment, fixture or test value names another site: the other-site-name test (tests/no-…-data.test.ts) (part of `pnpm test:unit`) fails on the first site's names.
- Architecture rules (`tests/architecture.test.ts`): `domain/` imports only `domain/`. `application/` imports `domain/`/`application/` and never calls `new Date()`/`Date.now()`/`process`. Every new test file goes in `decksModule.files`.
- SQL stores take `(payload, req?)` and run each statement on `await transactionDb(payload, req)` (`adapters/payload/transaction-db.ts`), as `ratings-store.ts` and `deck-rating-facts.ts` do.
- Migrations: Payload runs migration files in file-name order. Both new migrations must sort after `20261224_235900_legal_texts_ratings`. If `pnpm db:migrate:create` gives an earlier timestamp (it does on 2026-12-24), rename its `.ts` and `.json` to `20261225_000000_deck_stats`. The legal migration is `20261225_000100_legal_texts_deck_stats`.
- Tests while working: `pnpm test:unit` (prefix `HUB_PYTHON=<python ≥3.13>` if the default is not found), single files with `node --import tsx --test <file>`, and the affected group (`pnpm test --group=database|web|browser`). **The full `pnpm test` runs once, at the very end** (Final check), before asking to commit or push.
- Commits (AGENTS.md): no commit and no push without the owner's explicit yes for that action, and a yes to commit is not a yes to push. Every "Commit" step below means: stage the files, show the message, and stop. The controller asks the owner. Work on branch `feat/deck-stats` (hub) and on a branch of the `deckdock` repo for the add-on.
- Add-on checks: `cd addon && uv run pytest && uv run ruff check . && uv run ruff format --check . && uv run basedpyright`.

## Review Focus

- **Odd `X-Engrami-Fetch` values** (`INSTALL`, ` install `, `foo`, empty, `install, check`): trim and lowercase the value. A value that is not one of the four falls back to the no-header rule. Nothing throws (test in Task 1).
- **Counts added while a flush is writing, or a flush that fails**: no count is lost or counted twice. A second flush started during the first does not write the same counts again (test in Task 2).
- **Database slow or down at flush time**: serving `deck.json` never waits on the counter or the database. `count()` is synchronous and cannot throw into the route (test in Task 2, plus Task 4's use-case test with a throwing counter).
- **A count whose edition code no longer resolves** (deck or edition removed in admin, or a typo'd code): that row is dropped and the rest of the flush is written (test in Task 3).
- **Day and week boundaries**: a request at `23:59:59.999Z` and one at `00:00:00.000Z` fall on different days. A deck younger than 12 weeks still shows 12 weeks, with zeros. The current week's active-install average does not count today's partial day (tests in Tasks 1 and 6).

## What the reviews feature already put in place

The deck reviews (« Avis », `2026-12-24-reviews-design.md`) landed first. This plan builds on it:

- `RatingSummary { average; count }` (`application/ratings.ts`) and `RatingsStore.summary(subject)` (visible ratings only; average 0 when the count is 0). The author's « Statistiques » reuse it (Task 6).
- `CatalogueEntry.rating` / `CatalogueCard.rating`, filled by a `LEFT JOIN (… FROM ratings …) r` in the final `SELECT` of `catalogue-store.ts` `search`. The followers aggregate joins the same way (Task 5).
- `CatalogueDeckCard` pills: notes, then the rating pill (« 4,3/5 · 12 avis »), then the relative date. The followers pill goes right after the rating pill (Task 5).
- The deck page header (`DeckView.tsx`) has no rating: the average is at the top of the « Avis » section (`RatingsSection`). The follower count goes in the header's meta line (Task 5).
- `src/site/legal-texts.ts`: `previousLegalTexts` (2026-11-30), `engramiLegalTexts` (2026-12-24, with the reviews), `replacePlaceholderLegalPages`, and the migration `20261224_235900_legal_texts_ratings`. Task 8 adds one version to that history.
- `transaction-db.ts` (`transactionDb`), used by the stats store (Task 3).
- The e2e seed (`tests/e2e/decks-catalogue.setup.ts`) has three readers following the approved deck's `fr` edition. `follows.spec.ts` and `ratings.spec.ts` follow and unfollow it while the suite runs, so its follower count moves during the browser stage. The e2e assertions use the long deck instead (Task 5).

---

### Task 1: Stats domain rules

**Files:**
- Create: `src/modules/decks/domain/stats.ts`
- Test: `tests/decks.stats.test.ts` (new, add to `decksModule.files`)

**Interfaces:**
- Produces:
  - `DECK_STAT_METRICS = ['install', 'update', 'unknown', 'check', 'follows'] as const`, `type DeckStatMetric`, `type FetchMetric = Exclude<DeckStatMetric, 'follows'>`
  - `ADDON_USER_AGENT = 'Engrami'`, `FETCH_HEADER = 'x-engrami-fetch'`
  - `fetchMetric(input: { userAgent: string | null; fetch: string | null; ifNoneMatch: string | null }): FetchMetric | null`. Returns `null` for a non-add-on agent and for `apply`.
  - `utcDay(at: Date): string` (`YYYY-MM-DD`), `addDays(day: string, n: number): string`, `weekStart(day: string): string` (the Monday), `daysBetween(from: string, to: string): number`

- [ ] **Step 1: Write the failing tests** in `tests/decks.stats.test.ts`

```ts
void test('fetchMetric: the spec table, 200 and 304 alike', () => {
  const ua = 'Engrami'
  assert.equal(fetchMetric({ userAgent: ua, fetch: 'install', ifNoneMatch: null }), 'install')
  assert.equal(fetchMetric({ userAgent: ua, fetch: 'update', ifNoneMatch: null }), 'update')
  assert.equal(fetchMetric({ userAgent: ua, fetch: 'apply', ifNoneMatch: null }), null)
  assert.equal(fetchMetric({ userAgent: ua, fetch: 'check', ifNoneMatch: '"a"' }), 'check')
  assert.equal(fetchMetric({ userAgent: ua, fetch: null, ifNoneMatch: '"a"' }), 'check')
  assert.equal(fetchMetric({ userAgent: ua, fetch: null, ifNoneMatch: null }), 'unknown')
})
void test('fetchMetric: only the add-on is counted', () => {
  for (const userAgent of [null, '', 'Mozilla/5.0', 'engrami', 'Engrami/2', 'curl/8'])
    assert.equal(fetchMetric({ userAgent, fetch: 'install', ifNoneMatch: null }), null)
})
void test('fetchMetric: an odd header value falls back to the no-header rule', () => {
  const ua = 'Engrami'
  assert.equal(fetchMetric({ userAgent: ua, fetch: ' INSTALL ', ifNoneMatch: null }), 'install')
  assert.equal(fetchMetric({ userAgent: ua, fetch: 'foo', ifNoneMatch: '"a"' }), 'check')
  assert.equal(fetchMetric({ userAgent: ua, fetch: '', ifNoneMatch: null }), 'unknown')
  assert.equal(fetchMetric({ userAgent: ua, fetch: 'install, check', ifNoneMatch: null }), 'unknown')
})
void test('utcDay, weekStart, addDays: UTC days, Monday weeks', () => {
  assert.equal(utcDay(new Date('2026-12-24T23:59:59.999Z')), '2026-12-24')
  assert.equal(utcDay(new Date('2026-12-25T00:00:00.000Z')), '2026-12-25')
  assert.equal(weekStart('2026-12-24'), '2026-12-21') // Thursday → Monday
  assert.equal(weekStart('2026-12-21'), '2026-12-21')
  assert.equal(weekStart('2026-12-27'), '2026-12-21') // Sunday
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2026-03-01', -1), '2026-02-28')
  assert.equal(daysBetween('2026-12-21', '2026-12-24'), 3)
})
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --import tsx --test tests/decks.stats.test.ts`
Expected: FAIL, cannot find module `domain/stats`.

- [ ] **Step 3: Implement `src/modules/decks/domain/stats.ts`**

Day arithmetic goes through `Date.UTC` on the parsed parts, with no local time zone. The `Date` is only ever passed in, so the domain stays clock-free.

- [ ] **Step 4: Run the test again**: PASS. Then run `pnpm test:unit`: PASS (the architecture test accepts the new domain file and test file).

- [ ] **Step 5: Commit** (stage and stop; the controller asks the owner): `feat(decks): what a deck.json request counts as`

### Task 2: In-memory counter with a safe flush

**Files:**
- Create: `src/modules/decks/adapters/stats/counter.ts`, `src/modules/decks/application/stats.ts` (the count types only, for now)
- Test: `tests/decks.stats.test.ts`

**Interfaces:**
- Consumes: `FetchMetric` (Task 1), `RecordId` (`domain/model.ts`, a `number`).
- Produces:
  - In `application/stats.ts`: `interface FetchCount { deck: RecordId; edition: string; day: string; metric: FetchMetric }` (the edition is its code) and `interface CountRow extends FetchCount { count: number }`
  - `deckStatsCounter(options: { write: (rows: CountRow[]) => Promise<void>; warn: (error: unknown, pending: number) => void }): DeckStatsCounter`
  - `interface DeckStatsCounter { add(key: FetchCount): void; flush(): Promise<void>; pending(): number }`. `pending()` is the sum of the counts not yet written.
  - `startDeckStatsFlush(counter: DeckStatsCounter, options: { intervalMs: number; onSignal?: boolean }): () => void`. It starts an `unref()`'d interval and, with `onSignal`, `process.once('SIGTERM' | 'SIGINT', …)` listeners that call `flush()`. It returns `stop`.

Rules: `flush()` takes the current map and replaces it with an empty one before awaiting `write`. On rejection, it merges the taken counts back by addition and calls `warn`. A flush called while another is in flight awaits that one and then flushes what has accrued since. With nothing pending, it does not call `write`. `add` never throws and never returns a promise.

- [ ] **Step 1: Write the failing tests**

```ts
const key = (over: Partial<FetchCount> = {}): FetchCount =>
  ({ deck: 1, edition: 'fr', day: '2026-12-24', metric: 'check', ...over })

void test('counter: same key adds up, one row per key, cleared after a flush', async () => {
  const written: CountRow[][] = []
  const counter = deckStatsCounter({ write: async (rows) => { written.push(rows) }, warn: () => {} })
  counter.add(key()); counter.add(key()); counter.add(key({ metric: 'install' }))
  await counter.flush()
  assert.deepEqual(written[0]?.map((r) => [r.metric, r.count]).sort(), [['check', 2], ['install', 1]])
  assert.equal(counter.pending(), 0)
  await counter.flush()
  assert.equal(written.length, 1) // nothing pending: no write
})
void test('counter: a failed flush keeps its counts and warns; the next one writes them once', async () => {
  let fail = true
  const written: CountRow[] = []
  const warnings: number[] = []
  const counter = deckStatsCounter({
    write: async (rows) => { if (fail) throw new Error('db down'); written.push(...rows) },
    warn: (_e, pending) => warnings.push(pending),
  })
  counter.add(key())
  await counter.flush()
  assert.deepEqual(warnings, [1])
  counter.add(key())
  fail = false
  await counter.flush()
  assert.deepEqual(written.map((r) => r.count), [2])
})
void test('counter: counts added during a write are kept for the next flush, never doubled', async () => {
  let release!: () => void
  const written: CountRow[] = []
  const counter = deckStatsCounter({
    write: (rows) => new Promise((done) => { release = () => { written.push(...rows); done() } }),
    warn: () => {},
  })
  counter.add(key())
  const first = counter.flush()
  counter.add(key()); counter.add(key())
  const second = counter.flush() // waits for the first
  release(); await first
  release(); await second
  assert.deepEqual(written.map((r) => r.count), [1, 2])
})
void test('counter: add never throws while the database is failing', async () => {
  const counter = deckStatsCounter({ write: () => Promise.reject(new Error('x')), warn: () => {} })
  const flushing = counter.flush()
  assert.equal(counter.add(key()), undefined)
  await flushing
  assert.equal(counter.pending(), 1)
})
```

- [ ] **Step 2: Run the tests**: they FAIL (module missing).
- [ ] **Step 3: Implement `counter.ts`.** The map key is `` `${deck}\u0000${edition}\u0000${day}\u0000${metric}` `` (an edition code cannot contain U+0000).
- [ ] **Step 4: Run the tests again**: PASS. Then run `pnpm test:unit`: PASS.
- [ ] **Step 5: Commit** (stage and stop): `feat(decks): count deck fetches in memory, flushed safely`

### Task 3: `deck-stats` storage and the nightly follows snapshot

**Files:**
- Create: `src/modules/decks/adapters/payload/DeckStats.ts` (collection), `src/modules/decks/adapters/payload/stats-store.ts`
- Modify: `src/modules/decks/application/stats.ts` (the `StatsStore` port; Task 2 created the file, Task 6 adds the use case)
- Create: `src/migrations/20261225_000000_deck_stats.ts` + `.json` (`pnpm db:migrate:create deck_stats`, renamed as in Global Constraints, reviewed; its snapshot follows `20261224_110446_ratings.json`; the `down` follows `20261125_152000_accounts_orphan_sweep.ts` for the task-slug enums)
- Modify: `src/modules/decks/module.ts`:
  - add `DeckStats` after `RatingReports` in `collections`;
  - add `tasks` and `queues: ['decks']` (the module has neither yet);
  - put `'20261225_000000_deck_stats'` first in `migrations`, before `'20261224_110446_ratings'`;
  - add the new test files to `files`.
- Modify: `src/modules/decks/composition.ts` (`statsStore(payload, req?)`), `src/migrations/index.ts` (import and entry after `20261224_235900_legal_texts_ratings`), `src/payload-types.ts` (`pnpm generate:types`)
- Modify: `tests/run.mjs`: in the database stage « Intégration decks », run `tests/decks.stats.integration.ts` after `decks.ratings.integration.ts`, with `withoutTotp(environment('decks'))`.
- Test: `tests/decks.stats.integration.ts` (new)

**Interfaces:**
- Consumes: `FetchCount`, `CountRow` (Task 2, `application/stats.ts`), `DeckStatMetric`, `FetchMetric`, `utcDay` (Task 1), `transactionDb` (`adapters/payload/transaction-db.ts`).
- Produces, in `application/stats.ts`:
  - `interface StatsStore {`
    - `add(rows: readonly CountRow[]): Promise<void>`. One statement. A row whose (`deck`, `edition` code) matches no edition is dropped.
    - `snapshotFollows(day: string): Promise<void>`. For every edition, `count(follows)` as metric `follows` on `day`. Replaces, and writes zeros too.
    - `daily(deck: RecordId, from: string): Promise<{ edition: string; day: string; metric: DeckStatMetric; count: number }[]>`. Days ≥ `from`.
    - `totals(deck: RecordId): Promise<{ edition: string; metric: FetchMetric; count: number; first: string }[]>`. All-time sums, with the first day counted.
    - `editionFollows(deck: RecordId): Promise<{ edition: string; count: number }[]>`. Live, for editions with a latest version.
    - `followers(deck: RecordId): Promise<number>`. Distinct `follows.customer_id` over the deck's editions, live.
  - `}`
- Produces, in `stats-store.ts`:
  - `payloadStatsStore(payload: Payload, req?: Partial<PayloadRequest>): StatsStore`. Every statement runs on `await transactionDb(payload, req)`.
  - `FOLLOWERS_BY_DECK`, a `sql` fragment that Task 5's catalogue store reuses: `SELECT e.deck_id AS deck, count(DISTINCT f.customer_id) AS followers FROM follows f JOIN editions e ON e.id = f.edition_id GROUP BY e.deck_id`.
- Produces, in `module.ts`: task `{ slug: 'decks-follows-snapshot', retries: 2, schedule: [{ cron: '30 3 * * *', queue: 'decks' }], handler }`. The handler calls `statsStore(req.payload, req).snapshotFollows(utcDay(new Date()))`, then returns `{ output: {} }`, like `accounts-orphan-sweep` in `src/modules/accounts/module.ts`.

Collection `deck-stats`:
- Fields:
  - `deck`: relationship `decks`, required, indexed;
  - `edition`: relationship `editions`, required;
  - `day`: `date`, required, stored as `<day>T00:00:00.000Z`;
  - `metric`: `select` of `DECK_STAT_METRICS`, required;
  - `count`: `number`, required, integer, min 0.
- Add `indexes: [{ fields: ['deck', 'edition', 'day', 'metric'], unique: true }]`.
- Access copies `Follows.ts`: admins read, and nobody writes through Payload's API.
- The admin group is `Anki`, and the label is « Statistiques ».

Flush SQL in `add`:

```sql
INSERT INTO deck_stats (deck_id, edition_id, day, metric, count, created_at, updated_at)
SELECT e.deck_id, e.id, (v.day || 'T00:00:00Z')::timestamptz,
  v.metric::enum_deck_stats_metric, v.count, now(), now()
FROM (VALUES …) AS v(deck, code, day, metric, count)
JOIN editions e ON e.deck_id = v.deck AND e.code = v.code
ON CONFLICT (deck_id, edition_id, day, metric) DO UPDATE
SET count = deck_stats.count + excluded.count, updated_at = excluded.updated_at
```

- Build `VALUES` with `sql.join`, as `ratings-store.ts` `reportedBy` does.
- Every value is a bound parameter. Cast `v.deck::integer` and `v.count::integer`.
- `snapshotFollows` uses the same `ON CONFLICT` with `SET count = excluded.count`.

- [ ] **Step 1: Write the failing integration test** `tests/decks.stats.integration.ts`. Set it up like `tests/decks.follows.integration.ts`: an `_test` database, one author, one deck with editions `fr` and `fr-x`, and two learners. Assert:

```ts
const store = payloadStatsStore(payload)
await store.add([{ deck: deck.id, edition: 'fr', day: '2026-12-24', metric: 'check', count: 2 }])
await Promise.all([
  store.add([{ deck: deck.id, edition: 'fr', day: '2026-12-24', metric: 'check', count: 3 }]),
  store.add([{ deck: deck.id, edition: 'fr', day: '2026-12-24', metric: 'check', count: 4 }]),
])
// one row, 2 + 3 + 4
assert.deepEqual(await store.daily(deck.id, '2026-12-01'),
  [{ edition: 'fr', day: '2026-12-24', metric: 'check', count: 9 }])
// an unknown edition code is dropped, the rest is written
await store.add([
  { deck: deck.id, edition: 'nope', day: '2026-12-24', metric: 'install', count: 1 },
  { deck: deck.id, edition: 'fr-x', day: '2026-12-24', metric: 'install', count: 1 },
])
assert.equal((await store.totals(deck.id)).find((t) => t.edition === 'nope'), undefined)
// distinct followers: learner A follows both editions, B one → 2; editionFollows fr 2, fr-x 1
// snapshot: run twice the same day, after B unfollows in between → follows fr = 1 (replaced, not 3)
// snapshot writes zeros for an edition nobody follows
// deleting learner A's account (payload.delete customers) → followers 1
// no row holds anything but ids, day, metric, count: column names of deck_stats are exactly
// ['id','deck_id','edition_id','day','metric','count','updated_at','created_at']
```

- [ ] **Step 2: Run** `pnpm test --group=database`. Expected: FAIL (no `deck_stats` table, no store).
- [ ] **Step 3: Add the collection, the port types, the store, the task and the queue.**
  - Run `pnpm db:start`, then `pnpm db:migrate:create deck_stats`, and rename the files as in Global Constraints.
  - Review the SQL: the table, the enum, the unique index, the FKs, and the `ALTER TYPE … ADD VALUE 'decks-follows-snapshot'` on both job enums (`enum_payload_jobs_task_slug`, `enum_payload_jobs_log_task_slug`).
  - Write `down` like the accounts sweep's.
  - Run `pnpm generate:types`.
- [ ] **Step 4: Run** `pnpm test --group=database`. Expected: PASS, including `tests/migrations.integration.ts` (every migration of the index ran, and the latest `.json` snapshot by name equals Payload's schema). Then run `pnpm test:unit`: PASS (`tests/modules.test.ts` gathers the new task and queue).
- [ ] **Step 5: Commit** (stage and stop): `feat(decks): deck-stats table, flush upsert and nightly follows snapshot`

### Task 4: Count `deck.json` requests while serving

**Files:**
- Modify: `src/modules/decks/application/serve.ts` (`ServeDeps`, `ServeRequest`, `serveDeckFile`), `src/modules/decks/adapters/http/serve-route.ts` (`serve(request, head)`), `src/modules/decks/composition.ts` (`serveDeps`, `deckFetchCounter`)
- Modify: `tests/decks.serve.test.ts` (the shared `deps(store)` helper gains `count: () => {}` and `clock: () => new Date()`)
- Modify: `tests/run.mjs`, web stage « Decks : API de publication… »:
  - add `DECK_STATS_FLUSH_MS: '300'` to its `env`;
  - run `tests/decks.stats.http.ts` after `decks.serve.http.ts`;
  - add the file to the stage's file list.
- Test: `tests/decks.serve.test.ts`, `tests/decks.stats.http.ts` (new)

**Interfaces:**
- Consumes: `fetchMetric`, `utcDay` (Task 1), `deckStatsCounter`, `startDeckStatsFlush` (Task 2), `payloadStatsStore(...).add` (Task 3).
- Produces:
  - `ServeDeps` gains `count: (hit: FetchCount) => void` and `clock: () => Date`.
  - `ServeRequest` gains `client?: { userAgent: string | null; fetch: string | null; ifNoneMatch: string | null }`.
  - In `composition.ts`: `deckFetchCounter(payload: Payload): (hit: FetchCount) => void`.
    - It holds one process-wide counter on `globalThis[Symbol.for('engrami.deckStats')]`, so that dev reloads and duplicate bundles share it.
    - The first call starts the flush with `onSignal: true` and `intervalMs` from `DECK_STATS_FLUSH_MS` (a positive integer, otherwise 60000).
    - It writes with `payloadStatsStore(payload).add`.
    - It warns with `logger.warn({ err, pending }, 'deck_stats_flush_failed')` (`@/core/logger`).

Rule in `serveDeckFile`: count only once the deck is open (not hidden) and `latestFile` found `deck.json` (`target.kind === 'deck'`).
- If `request.client` is set and `fetchMetric(client)` is not `null`, call `deps.count({ deck: deck.id, edition: target.edition, day: utcDay(deps.clock()), metric })`.
- Wrap the call in `try/catch` and ignore failures: counting never changes the answer.
- In `serve-route.ts`, `serve(request, head)` passes `client` only when `head` is false (`GET`). It reads `user-agent`, `x-engrami-fetch` and `if-none-match`.

- [ ] **Step 1: Write the failing unit tests** in `tests/decks.serve.test.ts`. Use the file's `fakeStore(status, editions)` (deck `alice/verbs`, id 7) and its `files` (`deck.json`, `media/a b.png`):

```ts
const counting = (store: ServeStore, hits: FetchCount[]): ServeDeps => ({
  ...deps(store), count: (h) => hits.push(h), clock: () => new Date('2026-12-24T10:00:00Z'),
})
void test('serving counts deck.json for the add-on only, never media, index, 404, 410 or HEAD', async () => {
  const hits: FetchCount[] = []
  const addon = { userAgent: 'Engrami', fetch: 'install', ifNoneMatch: null }
  const approved = counting(fakeStore('approved', { fr: { version: 'v1', files } }).store, hits)
  const at = (path: string[], client?: typeof addon) =>
    ({ handle: 'alice', deckId: 'verbs', path, ...(client ? { client } : {}) })
  await serveDeckFile(approved, at(['fr', 'deck.json'], addon))
  await serveDeckFile(approved, at(['fr', 'media', 'a b.png'], addon))
  await serveDeckFile(approved, at(['index.json'], addon))
  await serveDeckFile(approved, at(['xx', 'deck.json'], addon))
  await serveDeckFile(approved, at(['fr', 'deck.json'])) // HEAD: no client
  await serveDeckFile(approved, at(['fr', 'deck.json'], { ...addon, userAgent: 'Mozilla/5.0' }))
  await serveDeckFile(counting(fakeStore('hidden', { fr: { version: 'v1', files } }).store, hits),
    at(['fr', 'deck.json'], addon))
  await serveDeckFile(counting(fakeStore('pending', { fr: { version: 'v1', files } }).store, hits),
    at(['fr', 'deck.json'], { ...addon, fetch: 'check' }))
  assert.deepEqual(hits, [
    { deck: 7, edition: 'fr', day: '2026-12-24', metric: 'install' },
    { deck: 7, edition: 'fr', day: '2026-12-24', metric: 'check' }, // pending is counted
  ])
})
void test('serving answers deck.json even when counting throws', async () => {
  const { store } = fakeStore('approved', { fr: { version: 'v1', files } })
  const result = await serveDeckFile({ ...deps(store), count: () => { throw new Error('x') } },
    { handle: 'alice', deckId: 'verbs', path: ['fr', 'deck.json'],
      client: { userAgent: 'Engrami', fetch: null, ifNoneMatch: null } })
  assert.equal(result.kind, 'blob')
})
```

- [ ] **Step 2: Run** `node --import tsx --test tests/decks.serve.test.ts`. Expected: FAIL (`hits` stays empty).
- [ ] **Step 3: Implement** the use-case rule, the route's `client` (GET only) and `serveDeps` (`count: deckFetchCounter(payload)`, `clock: () => new Date()`).
- [ ] **Step 4: Run the unit test again**: PASS. Then run `pnpm test:unit`: PASS.
- [ ] **Step 5: Write the HTTP test** `tests/decks.stats.http.ts`. On the production build (web stage), publish one deck with edition `fr` through `/api/publish/fr`, as `decks.serve.http.ts` does. Then send these `GET …/fr/deck.json` requests:
  - `User-Agent: Engrami` + `X-Engrami-Fetch: install`, twice;
  - `+ update`, once;
  - `+ apply`, once;
  - `+ check` with the ETag from the first answer (expect 304), once;
  - no header with `If-None-Match` (304), once;
  - no header and no `If-None-Match`, once;
  - `User-Agent: Mozilla/5.0` with `install`, once;
  - a `HEAD` with `install`, once;
  - a media file with `install`, once.

  Then:
  - hide the deck (`hideDeck`) and send one more `install` (expect 410);
  - poll `deck_stats` for that deck every 100 ms, for at most 5 s, until these counts are reached;
  - assert exactly `{ install: 2, update: 1, check: 2, unknown: 1 }`, and no other metric. Sum over the days `utcDay` gave before and after the requests, as a run across midnight splits them.
- [ ] **Step 6: Run** `pnpm test --group=web`. Expected: PASS (all `decks.*.http.ts` files).
- [ ] **Step 7: Commit** (stage and stop): `feat(decks): count installs, updates and checks of deck.json`

### Task 5: Public follower count

**Files:**
- Modify: `src/modules/decks/application/catalogue.ts`:
  - `CatalogueEntry` and `CatalogueCard` gain `followers: number` (after `rating`); `cards()` copies it;
  - `DeckPageResult` `found` gains `followers: number`; `deckPage` reads it with `deps.store.followers(deck.id)` once the deck is open;
  - `CatalogueStore` gains `followers(deck: RecordId): Promise<number>`.
- Modify: `src/modules/decks/adapters/payload/catalogue-store.ts`:
  - in `search`, the final `SELECT` adds `coalesce(f.followers, 0) AS followers`, with `LEFT JOIN (${FOLLOWERS_BY_DECK}) f ON f.deck = g.deck` next to the ratings join `r`;
  - the row type gains `followers: unknown`, mapped with `count(row.followers)`;
  - `followers(deck)` runs `SELECT followers FROM (${FOLLOWERS_BY_DECK}) x WHERE deck = ${deck}`, and gives 0 without a row.
- Modify: `src/modules/decks/catalogue-messages.ts`: `catalogue.followers(n)` and `deck.followers(n)`, FR and EN. Numbers go through `Intl.NumberFormat` (`fr-FR` / `en-GB`), as `catalogue.notes` does.
- Modify: `src/modules/decks/ui/components/CatalogueDeckCard.tsx`: in `pills`, add a followers pill right after the rating pill and before the relative date, only when `followers ≥ 1`.
- Modify: `src/modules/decks/ui/DeckView.tsx`, in the header's meta line (`<p className="text-sm wrap-anywhere text-muted-foreground">`): after `{updated}`, only when `≥ 1`, add the same `·` separator (`aria-hidden`), the `sr-only` comma, then `t.followers(page.followers)`.
- Modify the fixtures that need the new required fields:
  - `tests/decks.catalogue.ui.test.tsx`: `card()` gets `followers: 0`;
  - `tests/decks.page.ui.test.tsx`: `found()` gets `followers: 0`;
  - `tests/decks.preview.test.ts`: in the `CatalogueStore` fake, entries get `followers: 0`, and the store gets `followers: async () => 2`.
- Modify: `tests/e2e/decks-catalogue.setup.ts`: add a `follower(deck, label)` helper (a customer, no handle, no rating) that follows the `fr` edition. Two of them follow `CATALOGUE_SEED.long`. Update the file's header comment.
- Modify: `tests/e2e/decks-catalogue.spec.ts`
- Test: `tests/decks.catalogue.ui.test.tsx`, `tests/decks.page.ui.test.tsx`, `tests/decks.preview.test.ts`, `tests/decks.stats.integration.ts`

**Interfaces:**
- Consumes: `FOLLOWERS_BY_DECK` (Task 3).
- Produces:
  - `CatalogueCard.followers`, `DeckPageResult.followers`;
  - `catalogueMessages[locale].catalogue.followers(n: number): string` and `catalogueMessages[locale].deck.followers(n: number): string`;
  - FR: `1 suivi`, `2 suivis`, `1 234 suivis` (with the narrow no-break space that `fr-FR` formats with). EN: `1 follower`, `2 followers`.

- [ ] **Step 1: Write the failing tests**

```ts
// tests/decks.catalogue.ui.test.tsx (DeckCard renders pills as <span>s: order is read from the text)
void test('catalogue card: « 2 suivis » after the rating pill, from one follower up, nothing at 0', () => {
  const { container } = render(<CatalogueDeckCard locale="fr"
    deck={card({ followers: 2, rating: { average: 4.25, count: 12 } })} now={NOW} />)
  const text = container.textContent ?? ''
  assert.ok(text.indexOf('4,3/5 · 12 avis') < text.indexOf('2 suivis'))
  cleanup()
  render(<CatalogueDeckCard locale="fr" deck={card({ followers: 0 })} now={NOW} />)
  assert.equal(screen.queryByText(/suivi/), null)
  cleanup()
  render(<CatalogueDeckCard locale="en" deck={card({ followers: 1 })} now={NOW} />)
  assert.ok(screen.getByText('1 follower'))
})
// tests/decks.page.ui.test.tsx
void test('deck header: the follower count after the update, none at 0', () => {
  // DeckView with found({}, { followers: 1 }) → the header's meta line ends with « 1 suivi »;
  // with followers 0 → no « suivi » inside the <header>
})
```

  In `tests/decks.preview.test.ts`: `deckPage(...)` on the fake returns `followers: 2`, and `catalogue(...)` copies an entry's `followers` to its card.

  Integration (in `decks.stats.integration.ts`): learner A follows both editions and learner B one. Approve the deck. Then `catalogue(...)`, `recentDecks(...)` and `deckPage(...)` (from `src/modules/decks/server`) each give `followers === 2`.
- [ ] **Step 2: Run** `node --import tsx --test tests/decks.catalogue.ui.test.tsx tests/decks.page.ui.test.tsx tests/decks.preview.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the types, the SQL, the messages and the two components.
- [ ] **Step 4: Run** `pnpm test:unit`: PASS. Then run `pnpm test --group=database`: PASS (`decks.ratings.integration.ts` still reads its catalogue ratings).
- [ ] **Step 5: e2e.** In `decks-catalogue.spec.ts`:
  - in `catalogue à 390 px : nom, description et pseudo très longs ne débordent pas`, expect the long deck's card to contain « 2 suivis »;
  - in `page de deck à 390 px : textes très longs…`, expect the deck's `<header>` to contain « 2 suivis » for `fr` and « 2 followers » for `en`.

  The axe audits and overflow checks already in those tests cover the new text. Do not assert a count on the approved deck: other specs follow it while the suite runs.
- [ ] **Step 6: Run** `pnpm test --group=browser`. Expected: PASS.
- [ ] **Step 7: Commit** (stage and stop): `feat(decks): public follower count on decks`

### Task 6: Author statistics use case

**Files:**
- Modify: `src/modules/decks/application/stats.ts` (add the use case under the port)
- Modify: `src/modules/decks/server.ts` (`authorDeckStats`, and `export type { DeckStats } from './application/stats'`), `src/modules/decks/composition.ts` (`statsDeps(payload)`)
- Test: `tests/decks.stats.test.ts`

**Interfaces:**
- Consumes: `StatsStore` (Task 3), `addDays`, `weekStart`, `utcDay`, `daysBetween` (Task 1), `RatingSummary` (`application/ratings.ts`).
- Produces:
  - `interface StatsDeps { store: StatsStore; ratings: (deck: RecordId) => Promise<RatingSummary>; clock: () => Date }`. In `composition.ts`, `store` is `statsStore(payload)` and `ratings` is `(deck) => payloadRatingsStore(payload).summary(deck)`.
  - `interface DeckStats {`
    - `followers: number`: live, distinct accounts;
    - `rating: RatingSummary | null`: the visible ratings' average and count, `null` when the count is 0 (as `CatalogueEntry.rating`);
    - `active: number | null`: the average of the daily `check` sum over the 7 full days before today, rounded to an integer; `null` when the first count is less than one full day old;
    - `last30: { installs: number; updates: number; unknown: number }`: today and the 29 days before;
    - `allTime: { installs: number; updates: number; unknown: number; since: string | null }`;
    - `weeks: { start: string; follows: number | null; installs: number; active: number | null }[]`: exactly 12, oldest first, the last one containing today.
      - `follows`: the sum over editions of the week's latest `follows` snapshot (`null` without a snapshot).
      - `active`: the week's `check` sum divided by its full days before today (`null` when there are none).
      - `installs`: the week's `install` sum.
    - `editions: { code: string; installs: number; follows: number }[]`: sorted by code, all-time installs, live follows;
  - `}`
  - `deckStats(deps: StatsDeps, deck: RecordId): Promise<DeckStats>`
  - `server.ts`: `authorDeckStats(payload: Payload, deck: RecordId): Promise<DeckStats>`. Ownership is already checked by `authorDeck`, and the page only calls this with the id it returns.

- [ ] **Step 1: Write the failing tests** with a fake `StatsStore`, a fake `ratings` and `clock = 2026-12-24T10:00:00Z` (a Thursday):

```ts
void test('deckStats: 12 Monday weeks ending this week, zeros for a young deck', async () => {
  const stats = await deckStats(deps({ daily: [], totals: [] }), 1)
  assert.equal(stats.weeks.length, 12)
  assert.equal(stats.weeks[11]?.start, '2026-12-21')
  assert.equal(stats.weeks[0]?.start, '2026-10-05')
  assert.deepEqual(stats.weeks.map((w) => w.installs), Array(12).fill(0))
})
void test('deckStats: the reviews’ average and count, null without any', async () => {
  // ratings → { average: 4.25, count: 12 } → stats.rating deepEqual { average: 4.25, count: 12 }
  // ratings → { average: 0, count: 0 } → stats.rating === null
})
void test('deckStats: active installs average the 7 full days before today, today excluded', async () => {
  // check fr: 12-17..12-23 = 10 each, plus 500 on 12-24 (today) → active 10
  // check fr-x: 4 on 12-23 only → active round((70 + 4) / 7) = 11
})
void test('deckStats: unknown is separate, never part of installs; last 30 days bounded', async () => {
  // install 3 on 2026-11-25 (30th day back, inside), 5 on 2026-11-24 (outside), unknown 7 today
  // → last30 { installs: 3, updates: 0, unknown: 7 }, allTime.installs 8, since '2026-11-24'
})
void test('deckStats: follows per week are the latest snapshot of the week, summed over editions', async () => {
  // fr follows 2 on 12-15, 4 on 12-17; fr-x 1 on 12-16 → week 12-14: 5; week 12-21 with no snapshot: null
})
void test('deckStats: this week’s active average divides by the full days so far', async () => {
  // Thursday: Mon–Wed are full days; check 9 on each → weeks[11].active 9
})
```

- [ ] **Step 2: Run** `node --import tsx --test tests/decks.stats.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `deckStats`.** It reads these in parallel: `daily(deck, addDays(weekStart(today), -77))` (12 weeks), `totals`, `editionFollows`, `followers` and `ratings(deck)`. `today = utcDay(deps.clock())`.
- [ ] **Step 4: Run the tests again**: PASS. Then run `pnpm test:unit`: PASS.
- [ ] **Step 5: Commit** (stage and stop): `feat(decks): author statistics of a deck`

### Task 7: « Statistiques » section in the author space

**Files:**
- Create: `src/modules/decks/ui/DeckStatsSection.tsx`, `src/modules/decks/ui/components/WeeklyChart.tsx`
- Modify: `src/modules/decks/ui/AuthorDeckView.tsx`:
  - add an optional prop `stats?: DeckStats | null | undefined`, so `tests/decks.ui.test.tsx` needs no change;
  - render the section only when `stats` is set, after the `{received && deck.status !== 'hidden' && (…t.viewPage…)}` block and before `<DeckEditions`.
- Modify: `src/modules/decks/ui/AuthorDeckPage.tsx`: when a version is received (`editions.some((e) => e.versions.length > 0)`) and `deck.status !== 'hidden'`, load `authorDeckStats(payload, deck.id)` and pass it as `stats`.
- Modify: `src/modules/decks/messages.ts` (`deck.stats`, FR and EN)
- Modify: `tests/e2e/decks-author.spec.ts`, `tests/run.mjs` (browser stage `env`: `DECK_STATS_FLUSH_MS: '300'`)
- Test: `tests/decks.stats.ui.test.tsx` (new, add to `decksModule.files`)

**Interfaces:**
- Consumes:
  - `DeckStats` (Task 6);
  - `Section` (`ui/components/Section.tsx`): a `<section aria-labelledby="<id>-title">`, so a region named by its heading;
  - `formatAverage` (`ui/format.ts`);
  - `catalogueMessages[locale].ratings.summary(average, count)` (« 4,3 sur 5 · 12 avis ») and `.ratings.none` (« Pas encore d’avis. »).
- Produces:
  - `DeckStatsSection({ locale, stats }: { locale: Locale; stats: DeckStats })`, a `Section id="deck-stats"`.
  - `WeeklyChart({ locale, weeks, labels })`:
    - a server-rendered `<svg aria-hidden="true">` with `viewBox="0 0 600 200"` and `width="100%"`;
    - three polylines on separate scales: follows `stroke-chart-1`, installs `stroke-chart-2`, active `stroke-chart-4`;
    - a legend in text;
    - a `<table className="sr-only">` with one row per week (week start date, follows, installs, active). A `null` point is skipped in the chart and shown as « — » in the table.

The section's figures, in order:
1. followers (now);
2. the reviews: `ratings.summary(formatAverage(locale, rating.average), rating.count)`, or `ratings.none` when `rating` is `null`;
3. installs, updates, active installs (estimate) and unknown, for the last 30 days and since the start;
4. the chart;
5. the per-edition table.

Copy (`messages.ts`, `deck.stats`):

| key | FR | EN |
| --- | --- | --- |
| `title` | Statistiques | Statistics |
| `last30` | 30 derniers jours | Last 30 days |
| `allTime` | Depuis le début | Since the start |
| `followers` | Suivis | Followers |
| `followersHelp` | Comptes qui suivent au moins une édition, aujourd’hui. | Accounts following at least one edition, today. |
| `reviews` | Avis | Reviews |
| `installs` | Installations | Installs |
| `updates` | Mises à jour | Updates |
| `active` | Installations actives (estimation) | Active installs (estimate) |
| `activeHelp` | Moyenne des vérifications quotidiennes de l’extension sur les 7 derniers jours. | Average of the add-on’s daily checks over the last 7 days. |
| `unknown` | Version inconnue de l’extension | Unknown add-on version |
| `unknownHelp` | Téléchargements par une ancienne version de l’extension, qui ne dit pas s’il s’agit d’une installation ou d’une mise à jour. | Downloads by an older add-on version, which does not say whether it is an install or an update. |
| `chartTitle` | 12 dernières semaines | Last 12 weeks |
| `chartCaption` | Par semaine : suivis des éditions en fin de semaine, installations, installations actives par jour (estimation). | Per week: edition follows at the end of the week, installs, active installs per day (estimate). |
| `week` | Semaine du | Week of |
| `byEdition` | Par édition | By edition |
| `none` | — | — |

- [ ] **Step 1: Write the failing UI tests** in `tests/decks.stats.ui.test.tsx`:

```ts
void test('statistics: totals for 30 days and since the start, the estimate labelled as such', () => {
  render(<DeckStatsSection locale="fr" stats={sample} />)
  const section = screen.getByRole('region', { name: 'Statistiques' })
  assert.ok(within(section).getByText('Installations actives (estimation)'))
  assert.ok(within(section).getByText('Version inconnue de l’extension'))
  // installs and unknown are separate figures: sample has installs 3, unknown 7, nowhere « 10 »
})
void test('statistics: the reviews’ average and count, or « Pas encore d’avis. »', () => {
  // sample.rating { average: 4.25, count: 12 } → « 4,3 sur 5 · 12 avis » in the section
  // rating null → « Pas encore d’avis. »
})
void test('statistics: the chart is hidden from screen readers, a 12-row table says the same', () => {
  // container.querySelector('svg')?.getAttribute('aria-hidden') === 'true'
  // getByRole('table', { name: /12 dernières semaines/ }) has 12 body rows; a null active shows « — »
})
void test('statistics: per edition, installs and follows, named by language', () => {})
void test('statistics in English', () => {})
void test('the author deck page shows no statistics without stats', () => {
  // AuthorDeckView with the fixtures of tests/decks.ui.test.tsx and no `stats` → no region « Statistiques »
})
```

- [ ] **Step 2: Run** `node --import tsx --test tests/decks.stats.ui.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the section, the chart, the copy and the page wiring.
- [ ] **Step 4: Run** `pnpm test:unit`: PASS, `theme-contrast` and the other-site-name check included.
- [ ] **Step 5: e2e.** In `decks-author.spec.ts`, in the journey `espace auteur : pseudo, deck, jeton copié, publication, validation par l’admin`:
  - right after `const served = await page.request.get(\`/d/${handle}/verbs/en/deck.json\`)`, send the same `GET` with the headers `User-Agent: Engrami` and `X-Engrami-Fetch: install`;
  - go back to the author deck page and reload it until the « Statistiques » region shows « Installations » with 1 (at most 5 s);
  - run axe on the page, in light and in dark (reload after switching, as the journey already does).

  In `espace auteur à 390 px …`, check that the section causes no horizontal overflow when it is present.
- [ ] **Step 6: Run** `pnpm test --group=browser`. Expected: PASS.
- [ ] **Step 7: Commit** (stage and stop): `feat(decks): statistics section for the author`

### Task 8: Privacy text

The reviews feature keeps one earlier version (`previousLegalTexts`, 2026-11-30) and the current one (`engramiLegalTexts`, 2026-12-24). Its migration `20261224_235900_legal_texts_ratings` upgrades a page still holding the earlier text. The stats paragraph makes a third version.

Making the 2026-12-24 texts the only "previous" would not be enough. A database that has not yet run `20261224_235900` still holds the 2026-11-30 texts when that migration runs with the new code, and it must still recognise them. This covers a fresh database, and production if reviews ships together with stats. The smallest sound option is to **keep both earlier versions in a list**, and let the existing function recognise any of them. The terms do not change, so `LEGAL_TEXTS_VERSION` stays `'2026-12-24'`.

**Files:**
- Modify: `src/site/legal-texts.ts`:
  - rename the current `engramiLegalTexts` object to `reviewsLegalTexts` (exported; its comment says « 2026-12-24 »);
  - `engramiLegalTexts` = `reviewsLegalTexts` with the paragraph below inserted in `privacy`, FR and EN, with `insertAfter(…, 'Decks suivis :', …)` / `insertAfter(…, 'Followed decks:', …)`;
  - `export const earlierLegalTexts: readonly LegalTexts[] = [previousLegalTexts, reviewsLegalTexts]`;
  - `replacePlaceholderLegalPages` keeps its name and signature:
    - a page counts as "previous" when its plain text equals that of the same page in any earlier version;
    - the title it may keep is compared with the title of the version it matched;
    - a page whose text already equals the new text is skipped, as now.
- Modify: `src/migrations/20261224_235900_legal_texts_ratings.ts`: its comment only (it now loads whatever the current texts are).
- Create: `src/migrations/20261225_000100_legal_texts_deck_stats.ts`, data only, like `20261224_235900_legal_texts_ratings.ts`: `up` calls `replacePlaceholderLegalPages(payload, req)` and logs the pages; `down` logs and keeps the texts. Register it in `src/migrations/index.ts` after the deck-stats schema migration.
- Test: `tests/legal-texts.test.ts`

**Interfaces:**
- Produces: `reviewsLegalTexts`, `earlierLegalTexts`, `engramiLegalTexts` (now with the stats paragraph). `replacePlaceholderLegalPages(payload, req?)` keeps its signature.

Copy:
- FR: « Statistiques des decks : Engrami compte, par jour, les téléchargements et les vérifications de mise à jour de chaque deck par l’extension, et les suivis de chaque deck. Ces comptes ne contiennent rien qui permette d’identifier une personne : ni adresse IP, ni appareil, ni compte. Le nombre de personnes qui suivent un deck est public. »
- EN: « Deck statistics: Engrami counts, per day, the add-on’s downloads and update checks of each deck, and the follows of each deck. These counts hold nothing that identifies a person: no IP address, device or account. The number of people following a deck is public. »

- [ ] **Step 1: Write the failing tests** in `tests/legal-texts.test.ts`:
  - `legal: the privacy page says what deck statistics count and that followers are public`:
    - in `engramiLegalTexts`, match `/par jour/`, `/ni adresse IP/` and `/est public/` in FR, and `/per day/` and `/is public/` in EN;
    - the reviews paragraphs are still there (`/compte supprimé/`).
  - `legal: a privacy page still holding the 2026-12-24 texts gets the statistics; the terms, unchanged, are left alone`:
    - use the same fake `payload` as the existing tests, with pages built from `reviewsLegalTexts` (terms `version: '2026-12-24'`);
    - the pages replaced are `['fr:privacy', 'en:privacy']`, the written FR privacy matches `/Statistiques des decks/`, and no terms are written;
    - an EN privacy page edited by hand (one word changed) is kept.
  - The existing test `… still holding the 2026-11-30 texts gets the reviews additions …` keeps passing. It now also finds `/Statistiques des decks/` in the written FR privacy: one migration run takes the 2026-11-30 texts straight to the current ones.
- [ ] **Step 2: Run** `node --import tsx --test tests/legal-texts.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the texts, the list and the matching, and write the migration.
- [ ] **Step 4: Run** `pnpm test:unit` and `pnpm test --group=database`: PASS (`migrations.integration.ts` included).
- [ ] **Step 5: Commit** (stage and stop): `docs(legal): deck statistics in the privacy policy`

### Task 9: Add-on sends `X-Engrami-Fetch` (repo `deckdock`, `addon/`)

**Files:**
- Modify: `addon/src/engrami_addon/sources.py` (`fetch_deck`, line 307)
- Modify: `addon/src/engrami_addon/ui.py`:
  - `_check_one` (line 557) → `"check"`;
  - `_fetch_for_review` (653) → `"update"`;
  - `AddDialog._fetch_and_add` (1427) → `"install"`;
  - `_fetch_follow` (1666) → `"install"`.
- Modify: `addon/src/engrami_addon/adapter.py`: `download_update` (its `fetch_deck` call at line 869) → `"apply"`
- Modify, as in commit `f39958e chore(addon): 1.1.0`: `addon/pyproject.toml` (`version = "1.2.0"`), `addon/tests/test_package.py:86`, `addon/uv.lock` (`uv lock`), and the add-on's changelog.
- Test: `addon/tests/test_sources.py`, `addon/tests/test_ui_logic.py`, `addon/tests/test_adapter.py`, `addon/tests/test_follow_sync_ui.py`
- Hub side: `tests/decks.addon.test.py` calls `sources.fetch_deck(base_url, etag=…, transport=…)` twice, without `purpose`. Pass `purpose="install"`, then `purpose="check"`, only when `"purpose" in inspect.signature(sources.fetch_deck).parameters`. The harness then runs against add-ons before and after 1.2.0.

**Interfaces:**
- Produces:
  - `FETCH_HEADER = "X-Engrami-Fetch"` and `FetchPurpose = Literal["install", "update", "apply", "check"]`;
  - `fetch_deck(base_url: str, *, etag: str | None, purpose: FetchPurpose, transport: Transport = urllib_transport) -> FetchedDeck | None`. `purpose` is required, so basedpyright finds every call site.
  - The header goes on every `deck.json` request, the GitHub raw sources included (harmless there). Media requests get no header. The `User-Agent` stays `"Engrami"`.

- [ ] **Step 1: Write the failing tests**:
  - `test_fetch_deck_sends_its_purpose`: with `FakeTransport`, `headers["X-Engrami-Fetch"] == p` for each of the four purposes, and `If-None-Match` is unchanged;
  - `test_check_one_sends_check_with_etag` and `test_fetch_for_review_sends_update`: `ui._check_one(_sub(etag='"e"'), transport)`, with a recording transport;
  - `test_fetch_follow_sends_install`;
  - in `test_adapter.py`: `download_update` sends `apply` on `deck.json` and no header on media;
  - in `test_follow_sync_ui.py` (near line 527): `_fetch_and_add` sends `install`;
  - in `test_package.py`: the version is `1.2.0`.
- [ ] **Step 2: Run** `cd addon && uv run pytest`. Expected: FAIL (missing `purpose`, no header).
- [ ] **Step 3: Implement**, bump the version and run `uv lock`. Update the hub harness as above.
- [ ] **Step 4: Run** `uv run pytest && uv run ruff check . && uv run ruff format --check . && uv run basedpyright`: all PASS.
- [ ] **Step 5: Commit** (stage and stop), with three messages:
  - deckdock repo: `feat(addon): say what each deck.json fetch is for`, then `chore(addon): 1.2.0`;
  - hub: `test(decks): add-on harness sends the fetch purpose`.

  The release (tag `addon-v1.2.0`, AnkiWeb upload) is the owner's call, before or after the hub ships: the hub does not need it.

### Final check (hub)

- [ ] Run `pnpm test` once (full suite, about 15 min). Expected: every stage passes. The real add-on check of the web stage is skipped unless the add-on sources are at `ENGRAMI_ADDON_SRC` (default `../engrami/addon/src`).
- [ ] Report to the controller: the commits staged and waiting for the owner's yes (hub and add-on), and the test results.
