# Media stored once, sent once: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give each author a record of the files they have proved they hold, and count the quota
on those files. Accept media sent ahead in chunks, accept light editions (`deck.json` without the
media the author holds), and delete the media sent ahead that no version uses.

**Architecture:**
- **Holdings:** a new `media-holdings` collection, one row per (author, sha256). It drives the
  quota, the "missing" query and the right to omit a media file.
- **Blobs:** they stay global (`blob-store.ts`).
- **Light editions:** the edition workspace hard-links the held blobs before the checker runs, so
  the checker and serving do not change.
- **Locking:** a Postgres advisory lock is taken shared by uploads, from `putBlob` to the holding
  insert, and exclusive by the daily garbage collection.

**Tech Stack:** Next.js 16, Payload 3.90 (Postgres, drizzle `sql`), node:test with tsx, Python
checker `engrami check`.

**Spec:** `docs/superpowers/specs/2026-12-26-media-dedup-design.md` (approved 2026-12-26). Read it
first: this plan does not repeat its reasons.

## Global Constraints

- **No commit and no push without Nayan's explicit yes for that action** (`AGENTS.md`). Every
  task ends with a checkpoint, not a commit. One commit, or a series, is proposed at the end.
- **Kit files are not edited.** Engrami's work goes in `src/modules/decks/**`, `src/site/**`,
  `src/app/(frontend)/api/**` (route stubs only), `src/migrations/**`, `site.config.json` and
  `tests/` (site tests). A missing kit extension point is reported to the 00, not patched.
- **Tests run through the machine's gate:**
  - `cd ~/Documents/projets-perso/plateforme-art-app && pnpm -s machine demander --tests`;
  - then `TEST_SUITE_LOCK=off pnpm test …`;
  - then always `pnpm -s machine rendre --tests`.
  - `pnpm test:unit` needs no gate.
- **During the work:** `pnpm test:unit`, plus `pnpm test --group=database` or `--group=web` when a
  task touches them. `pnpm test` in full runs once, at the end.
- **Commits:** author `Nayan Chauveau <47757645+NayanChauveau@users.noreply.github.com>`, with no
  Claude line.
- **Hash:** sha256, 64 lowercase hex characters (`/^[0-9a-f]{64}$/`, `blobPath` already enforces
  it).
- **Values from the spec:**

  | Name | Value |
  | --- | --- |
  | Holding TTL when unreferenced | 7 days |
  | Missing query | at most 50 000 entries, body ≤ 8 388 608 bytes |
  | Media chunk | ≤ 104 857 600 bytes compressed, ≤ 20 000 files, ≤ 10 485 760 bytes per file, ≤ 524 288 000 bytes decompressed |
  | Publish rate per deck | 120 / 10 min |
  | Media chunks per deck | 30 / 10 min |
  | Missing queries per deck | 60 / 10 min |
  | `deck.json` | 24 MiB (25 165 824), if Task 1 passes |
  | GC cron | `0 4 * * *`, queue `decks` |
  | Orphan sweep age | 24 h |

- **Migration:** `20261229_000000_media_holdings`. The branch starts from `origin/main`.

## Review Focus

1. **The same sha256 listed twice in one `deck.json`, under two filenames.** Both links are made,
   one holding is touched, and the quota counts it once. Test in Task 5.
2. **A light edition whose `deck.json` lists a file of another author** (the sha256 is held by
   someone else, not by this author). Expected: 422 "missing media", never linked. Test in Task 5.
3. **A media chunk whose entry name is a valid hash but whose bytes are different.** Expected:
   422, no holding, and the blob is not kept under the false name. Test in Task 6.
4. **The GC running while a light edition is between materialization and record.** Expected:
   the record fails cleanly, the publish answers 409 "retry", and no version references a deleted
   blob. Test in Task 7.
5. **A re-run of the same CI job on a light edition** (`already_published`). Expected: the
   complete file maps compare equal even though the archives differ. Test in Task 5.

---

### Task 1: Memory test for a 24 MiB `deck.json` (do this first)

**Files:**
- Create: `tests/decks.deck-json-memory.check.ts`. This is a manual check, not in the suite.
- Modify: `src/modules/decks/adapters/files/workspace.ts` (`MAX_DECK_JSON_BYTES`, its comment)

- [ ] **Step 1:** Write a script that builds two `deck.json` files of 25 165 824 bytes:
  - one in the large audio deck's shape (notes with 36 field keys, mostly empty), valid for the checker;
  - one costly one (`[[],[],…]` inside a valid top-level object).

  Run on each:
  - the checker through `pythonChecker` (`adapters/python/checker.ts`), with its 768 MiB cap;
  - `JSON.parse` in Node under `--max-old-space-size` equal to the web container's heap. Read
    `SITE_MEMORY_WEB` in `deploy/` to get it.
- [ ] **Step 2:** Run it, twice in parallel, as the 2 publish slots would.
  Expected:
  - the checker either accepts the file or reports `CheckerOutOfMemory`, which is not a crash;
  - the Node peak RSS stays below the container limit minus 256 MiB.
- [ ] **Step 3, if it passes:** set `MAX_DECK_JSON_BYTES = 25_165_824` and update the comment.
- [ ] **Step 3, if it fails:** keep 24 MiB, but add `exclusive: boolean` to the slot request.
  `PublishDeps.slot(weight: 1 | 2)` takes both permits when `deck.json` is over 16 MiB. The
  declared size is known after `unpack`, so the slot is re-acquired with weight 2 before `check`.
  Extend `adapters/http/semaphore.ts` with `acquire(weight)`.
- [ ] **Step 4:** Record the measured numbers in the spec's limits table.
- [ ] **Checkpoint:** run `pnpm test:unit`. The workspace tests that pin 16 MiB are updated.

### Task 2: Domain rules for media

**Files:**
- Create: `src/modules/decks/domain/media.ts`
- Modify: `src/modules/decks/domain/quotas.ts` (the comment on `MAX_AUTHOR_STORED_BYTES`, which
  now counts distinct files)
- Test: `tests/decks.media.test.ts`

**Interfaces:**
- Produces:
  - `MediaRef = { sha256: string; size: number }`
  - `isSha256(s: string): boolean`
  - `isMediaFilename(s: string): boolean`: non-empty, ≤ 255 bytes UTF-8, no `/`, no `\`, no NUL,
    not `.` or `..`
  - `MAX_MEDIA_FILE_BYTES = 10_485_760`
  - `MAX_MISSING_QUERY = 50_000`
  - `HOLDING_TTL_MS = 7 * 86_400_000`
  - `parseMissingQuery(body: unknown): Result<MediaRef[], PublishIssue[]>`, using the existing
    `domain/result.ts`, deduplicated by sha256

- [ ] **Step 1:** Write the failing tests.
  - `isSha256`: accepts 64 lowercase hex; refuses uppercase, 63 characters and a non-hex
    character.
  - `isMediaFilename`: refuses `''`, `.`, `..`, `a/b`, `a\b`, `a\u0000b` and a 256-byte name;
    accepts `a b.mp3` and `日本.mp3`.
  - `parseMissingQuery`:
    - `{media:[{sha256:h,size:3},{sha256:h,size:3}]}` gives one ref;
    - 50 001 entries are refused, with `where: 'media'`;
    - a size of -1 or of 10 485 761 is refused;
    - a body that is not an object is refused.
- [ ] **Step 2:** Run `pnpm test:unit`. The new tests fail: the module is not found.
- [ ] **Step 3:** Implement `domain/media.ts`.
- [ ] **Step 4:** Run `pnpm test:unit`. Expected: PASS.
- [ ] **Checkpoint** (no commit).

### Task 3: Read `media[]` from `deck.json` without parsing it

**Files:**
- Create: `src/modules/decks/adapters/files/declared-media.ts`
- Test: `tests/decks.files.test.ts` (add cases)

**Interfaces:**
- Produces: `declaredMedia(text: string): { filename: string; sha256: string; size: number }[] |
  undefined`.
  - It is a single forward scan, like `declaredEdition`, decoding only the top-level key `media`
    and its entries' three keys. It skips every other value without building it.
  - It returns `undefined` on malformed input, or when an entry lacks a string `filename`, a
    string `sha256` or an integer `size`. The checker then reports the real error.
  - The last key wins, as in `JSON.parse`.

- [ ] **Step 1:** Write the failing tests:
  - it gives the same result as `JSON.parse(text).media` on `deckJson()` from
    `tests/support/deck-archive.ts`, with 3 media;
  - escaped filenames (`"a\\u00e9.mp3"` gives `aé.mp3`);
  - `media` before and after `notes`;
  - a duplicate `media` key, where the last wins;
  - `{"media": 3}` gives `undefined`;
  - a truncated text gives `undefined`;
  - a 20 MB text of 50 000 entries is scanned in under 1 s.
- [ ] **Step 2:** Run `pnpm test:unit`. Expected: FAIL.
- [ ] **Step 3:** Implement it, reusing the scanner helpers of `declared-edition.ts`. Extract them
  into a shared local module if the code would otherwise be duplicated.
- [ ] **Step 4:** Run `pnpm test:unit`. Expected: PASS.
- [ ] **Checkpoint.**

### Task 4: The holdings collection, its store, the migration and the backfill

**Files:**
- Create: `src/modules/decks/adapters/payload/MediaHoldings.ts`. Slug `media-holdings`, table
  `media_holdings`, fields:
  - `author` (relationship to `authors`, required, indexed);
  - `sha256` (text, required, indexed);
  - `size` (number, required);
  - `referenced` (checkbox, default false);
  - `lastSeenAt` (date, required).

  It has a unique compound index on (author, sha256), `admin.hidden: true`, and access for the
  system only (the same helpers as `Versions.ts`).
- Create: `src/modules/decks/adapters/payload/holdings-store.ts`
- Create: `src/migrations/20261229_000000_media_holdings.ts` (and its `.json`), produced by
  `pnpm payload migrate:create media_holdings`. Then the backfill is added by hand at the end of
  `up`.
- Modify:
  - `src/modules/decks/module.ts` (the collection, the migration name first in `migrations`);
  - `src/migrations/index.ts`;
  - `src/payload-types.ts` (`pnpm generate:types`);
  - `tests/site-suite.mjs` (add `tests/decks.media.integration.ts` to `databaseStages`).
- Test: `tests/decks.media.integration.ts`

**Interfaces:**
- Produces, in `application/ports.ts`:

  ```ts
  export interface HoldingsStore {
    /** The sha256s of `refs` the author holds; refreshes their lastSeenAt. */
    held(author: RecordId, sha256s: readonly string[]): Promise<Set<string>>
    /** Sum of size over the author's holdings. */
    heldBytes(author: RecordId): Promise<number>
    /** Inserts missing holdings (referenced=false), keeps existing rows. Returns how many were new. */
    addUnreferenced(author: RecordId, files: readonly MediaRef[]): Promise<number>
  }
  ```

- Also produces: `backfillHoldingsSql` (exported from the migration file). It is one
  `INSERT … SELECT DISTINCT ON (author, sha256) … FROM versions CROSS JOIN LATERAL
  jsonb_each(files) … ON CONFLICT DO NOTHING`, with `referenced = true` and `last_seen_at =
  now()`.
- Bulk writes go in batches of 1 000 rows, through `payload.db.drizzle.execute(sql…)` (my call).

- [ ] **Step 1:** Write the failing integration tests, on the real Postgres of the `database`
  group:
  - two authors and three versions sharing files; after the backfill, `heldBytes` counts each
    distinct sha256 once per author;
  - `held` refreshes `lastSeenAt` and ignores the other author's rows;
  - `addUnreferenced` with 2 500 refs, of which 1 is already held, returns 2 499;
  - the unique index refuses a duplicate (author, sha256) written directly.
- [ ] **Step 2:** Run `pnpm test --group=database`, through the gate. Expected: FAIL (no table).
- [ ] **Step 3:** Implement the collection, generate the migration, add the backfill, and
  implement `payloadHoldingsStore(payload, req?)`.
- [ ] **Step 4:** Run `pnpm test --group=database`. Expected: PASS, including the kit's check that
  "an empty database migrated matches the schema, and no migration is pending".
- [ ] **Checkpoint.**

### Task 5: Quota on holdings, and light editions

**Files:**
- Modify: `src/modules/decks/application/publish.ts`
- Modify: `src/modules/decks/adapters/files/workspace.ts`
- Modify: `src/modules/decks/adapters/payload/publish-store.ts`
- Modify: `src/modules/decks/composition.ts` (wiring, `PUBLISH_RATE.limit = 120`)
- Test: `tests/decks.publish.test.ts` (fake workspace and in-memory store),
  `tests/decks.workspace.test.ts`, `tests/decks.integration.ts`

**Interfaces:**
- Consumes: `HoldingsStore` (Task 4), `declaredMedia` (Task 3), `isMediaFilename` (Task 2).
- Changes `EditionWorkspace`:
  - **new:** `materialize(held: (sha256s: string[]) => Promise<Set<string>>):
    Promise<PublishIssue[]>`. It is called after `unpack` and before `check`. For each
    `declaredMedia` entry whose `media/<filename>` is absent from the archive, it validates the
    filename, asks `held` once with all the absent sha256s, and hard-links
    `blobPath(dataDir, sha256)` into `media/<filename>`. It returns one issue per entry that is
    not held (`where: 'media/<filename>'`, the message says the file must be uploaded first), at
    most `MAX_ISSUES`. When `declaredMedia` is `undefined`, it does nothing and the checker
    reports the error.
  - **new:** `received(): Promise<FileMap>`: the files that came in the archive (a subset of
    `files()`).
  - `keep()` stores only `received()`.
- Changes `PublishStore`:
  - `authorStoredBytes` is replaced by `authorHeldBytes(deck: RecordId): Promise<number>` and
    `unheldBytes(deck: RecordId, files: FileMap): Promise<number>` (the bytes of the distinct
    sha256s of `files` that the author does not hold).
  - `NewVersion` gets `received: MediaRef[]` and `linked: string[]` (sha256s).
  - `record` additionally:
    - inserts `received` as holdings with `referenced = true`;
    - sets `referenced = true` on `linked`, and on any received sha256 that was already a row;
    - returns the new outcome `'holding_gone'`, and rolls back, when a `linked` row no longer
      exists.
- `PublishDeps` gets `blobWindow<T>(fn: () => Promise<T>): Promise<T>` (Task 7 provides the real
  lock; until then an identity). `keep()` and `record()` run inside it.
- Quota rule: refused when `held + unheld > MAX_AUTHOR_STORED_BYTES`, with the same message,
  where the size shown is `unheld`.
- On `'holding_gone'`: refuse with 409, `where: 'media'`, "Some media expired while publishing.
  Re-run the workflow."

- [ ] **Step 1:** Write the failing unit tests in `decks.publish.test.ts`:
  - a light edition whose media are all held is `published`; `keep` got only `deck.json`;
    `record` got the complete `files` and `linked` with the held sha256s;
  - a light edition missing one held file is refused with 422; its issue names
    `media/<filename>`; `check` was never called;
  - quota: the author holds 1.9 GiB, and an edition re-using all of it plus 50 MiB of new files is
    accepted; one with 200 MiB of new files is refused with 403, and the message shows 0.20 GiB;
  - Review Focus 5: a light re-run of a version first published with a full archive is
    `already_published`;
  - Review Focus 4: `record` answering `'holding_gone'` gives 409 `where: 'media'`.
- [ ] **Step 2:** Write the failing workspace tests in `decks.workspace.test.ts`, with a real
  temporary `dataDir`:
  - a held blob is hard-linked (same inode, `stat.ino`) and the real checker passes;
  - Review Focus 1: two filenames with the same sha256 both get linked, and `held` is called with
    one sha256;
  - a filename `../x` in `media[]` is never created outside `media/`, and the issue is reported;
  - `received()` excludes the linked files.
- [ ] **Step 3:** Write the failing integration tests in `decks.integration.ts`:
  - `record` with `linked` marks the holdings referenced;
  - `record` with a `linked` sha256 whose row was deleted returns `'holding_gone'` and writes
    nothing;
  - Review Focus 2: a sha256 held only by another author is not counted as held.
- [ ] **Step 4:** Run `pnpm test:unit`. Expected: FAIL.
- [ ] **Step 5:** Implement. In `publish.ts`, call `materialize` between steps 4 and 5, with
  `held = (s) => holdings.held(deck.authorId, s)`. Leave the order of the other checks unchanged.
- [ ] **Step 6:** Run `pnpm test:unit`, then `pnpm test --group=database` through the gate.
  Expected: PASS.
- [ ] **Checkpoint.**

### Task 6: The two new endpoints

**Files:**
- Create: `src/modules/decks/application/media.ts`
- Create: `src/modules/decks/adapters/files/media-chunk.ts`
- Create: `src/modules/decks/adapters/http/media-routes.ts`
- Create: `src/app/(frontend)/api/envois/publish-media/route.ts` (re-export of the stream route)
- Create: `src/app/(frontend)/api/publish-missing/route.ts` (re-export of the JSON route)
- Modify: `site.config.json`, in `requests`:
  - `streamRoutes` gets `{ "path": "/api/envois/publish-media", "maxBytes": 104857600, "public":
    "/api/publish-media" }`;
  - `bodyLimits` gets `{ "path": "/api/publish-missing", "maxBytes": 8388608 }`.
- Modify: `src/modules/decks/composition.ts` and `server.ts` (rate limiters `MEDIA_UPLOAD_RATE =
  { limit: 30, windowMs: 600_000 }` and `MISSING_RATE = { limit: 60, windowMs: 600_000 }`; the
  slots are shared with publishing)
- Test: `tests/decks.media.test.ts` (use cases, with fakes), `tests/decks.workspace.test.ts`
  (chunk), `tests/decks.http.ts` (real routes, `web` group)

**Interfaces:**
- Produces:
  - `missingMedia(deps, { token, body }): Promise<{ httpStatus: 200 | 401 | 410 | 422 | 429; body: { missing: string[] } | PublishBody; retryAfter?: number }>`
  - `uploadMedia(deps, { token, archive }): Promise<{ httpStatus: 200 | 401 | 403 | 408 | 410 | 413 | 422 | 429 | 503; body: { status: 'stored'; received: number; new: number; errors: [] } | PublishBody; retryAfter?: number }>`
  - `MediaChunkWorkspace`:
    - `receive()` (as editions);
    - `unpack(): Promise<PublishIssue[]>`: a flat layout, entry names must satisfy `isSha256`,
      and the limits are those of the Global Constraints;
    - `files(): Promise<MediaRef[]>`;
    - `keep(): Promise<void>`: `putBlob` per file, with an error if the computed sha256 differs
      from the name;
    - `dispose()`.
- Order in `uploadMedia`:
  1. the token (401), then the rate limit (429);
  2. a hidden deck (410);
  3. the slot (503);
  4. `receive` (413 or 408);
  5. `unpack` (422);
  6. every entry hashed and compared with its name before anything is kept (422, nothing kept);
  7. the quota on `unheld` (403);
  8. inside `blobWindow`: `keep`, then `addUnreferenced`;
  9. 200.
- The token's last use is recorded as in `publishEdition`.
- The JSON route uses the kit's `answerRoute` (`src/core/http/contract.ts`) with `maxBody:
  8_388_608` if it supports bearer routes. Otherwise it is a plain route handler that mirrors
  `publish-route.ts`'s headers.

- [ ] **Step 1:** Write the failing use-case tests:
  - `missing` returns only the sha256s this author does not hold;
  - a sha256 held only by another author is reported as missing;
  - Review Focus 3: a chunk entry named with a valid sha256 but holding other bytes gives 422,
    `addUnreferenced` is not called, and no blob exists under that name;
  - a chunk that would exceed the quota gives 403;
  - the 31st upload in 10 minutes gives 429 with `retryAfter`.
- [ ] **Step 2:** Write the failing HTTP tests (`web` group):
  - `POST /api/publish-missing` with 50 000 refs is accepted, and above 8 MB the answer is 413;
  - `POST /api/publish-media` with a 2-file chunk, then a light edition through `POST
    /api/publish/<edition>`, is published, and the media are served at
    `/d/<handle>/<deck>/<edition>/media/<file>`;
  - Traefik's rule: `deploy/site_config.py` routes `/api/publish-missing` to no stream route. Add
    the assertion in `tests/test_hub_image.py`, which is a site test.
- [ ] **Step 3:** Run them. Expected: FAIL.
- [ ] **Step 4:** Implement.
  - If `streamRoutes` with two entries or `bodyLimits` is refused by the kit's checks, stop and
    write the request for the 00 in the shared notes folder.
- [ ] **Step 5:** Run `pnpm test:unit`, then `pnpm test --group=web` through the gate. Expected:
  PASS.
- [ ] **Checkpoint.**

### Task 7: The advisory lock and the garbage collection

**Files:**
- Create: `src/modules/decks/adapters/payload/blob-lock.ts`
- Create: `src/modules/decks/application/media-gc.ts`
- Modify: `src/modules/decks/adapters/payload/holdings-store.ts` (the GC queries)
- Modify: `src/modules/decks/module.ts` (task `decks-media-gc`, `retries: 1`, schedule
  `[{ cron: '0 4 * * *', queue: 'decks' }]`)
- Modify: `src/modules/decks/composition.ts` (`blobWindow` = the shared lock)
- Test: `tests/decks.media.integration.ts`, `tests/decks.media.test.ts`

**Interfaces:**
- Produces:
  - `MEDIA_BLOB_LOCK_KEY = 0x656e6772`;
  - `withBlobLock<T>(payload, mode: 'shared' | 'exclusive', fn: () => Promise<T>): Promise<T>`.
    It runs on a dedicated client from the drizzle pool, with `pg_advisory_lock_shared` or
    `pg_advisory_lock`, then `…unlock` in a `finally`, and releases the client. These are session
    locks, because the window spans file I/O outside any transaction.
  - `collectMedia(deps: { holdings: GcStore; blobs: BlobFiles; clock: () => Date }): Promise<{ holdingsDeleted: number; blobsDeleted: number; orphansDeleted: number }>`,
    run entirely inside `withBlobLock(…, 'exclusive', …)`.
- `GcStore`:
  - `deleteStale(before: Date): Promise<string[]>`: one `DELETE … WHERE referenced = false AND
    last_seen_at < $1 RETURNING sha256`;
  - `unused(sha256s: string[]): Promise<string[]>`: those with no holding left and in no
    `versions.files` map;
  - `allHeld(): AsyncIterable<string>`, or a `Set`: the distinct sha256s of all holdings.
- `BlobFiles` (in `adapters/files/blob-store.ts`):
  - `remove(sha256): Promise<void>`;
  - `list(): AsyncIterable<{ sha256: string; mtime: Date }>`.

- [ ] **Step 1:** Write the failing tests:
  - an unreferenced holding seen 8 days ago is deleted, and so is its blob; one seen 6 days ago
    is kept;
  - a referenced holding older than 30 days is kept, and so is its blob;
  - a blob whose unreferenced holding expires for author A, but which B holds, is kept;
  - a blob in a `versions.files` map with no holding (defensive case) is kept;
  - an orphan blob file 25 hours old with no holding is removed, and one 23 hours old is kept;
  - Review Focus 4, integration: a light publish holds the shared lock between `keep` and
    `record`, and `collectMedia` started meanwhile waits for it and then keeps the blob (now
    referenced). Also: when GC deletes the holding before the publish's window starts, `record`
    gives `'holding_gone'`.
- [ ] **Step 2:** Run `pnpm test:unit` and `--group=database`. Expected: FAIL.
- [ ] **Step 3:** Implement, and wire `blobWindow` in `composition.ts` for both `publishEdition`
  and `uploadMedia`.
- [ ] **Step 4:** Run again. Expected: PASS.
- [ ] **Checkpoint.**

### Task 8: Documentation, the handover to `deckdock`, and the full suite

**Files:**
- Modify: `README.md` (the hub's publishing section, with the new endpoints, the limits and the
  quota; the line saying shared blobs are not deducted is removed)
- Create, in the shared notes folder: `media-dedup-deckdock-handover.md`. It describes:
  - the client protocol of spec §9;
  - the exact request and answer shapes of Task 6;
  - the retry policy (5 attempts, 15 minutes at most, honouring `Retry-After`);
  - the 404 fallback;
  - that the vendored copy in the add-on must be refreshed.

- [ ] **Step 1:** Write the docs.
- [ ] **Step 2:** Run `pnpm test` in full, once, through the gate. Expected: every group green.
  The `performance` group is not needed, since no page changes.
- [ ] **Step 3:** Ask Nayan for the commit (author and message per the Global Constraints). Push
  and the PR are separate yeses.
