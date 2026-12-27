# Media stored once, sent once: design

Status: approved by the owner on 2026-12-26. The owner made two decisions on 2026-12-26: a deck the size of
The large audio deck must be publishable, and media are sent separately, before light editions (approach
A). Lines marked **(my call)** were filled in by Claude and are open to correction.

## Intent

The hub should store each media file once, keyed by its content, and share it between the versions
and editions of a deck, and between decks. An author's quota should count only the bytes they
actually brought. A publish should never have to send again a media file the author already gave
the hub.

Two demos ran into the current limits (`deckdock/launch/demos/*/REPORT.md`):

- **A 16-language CrowdAnki deck** has 48 editions (16 languages × 3 variants) that share the same 557
  files (16.6 MB). The hub counts 767 MB per release, so the third release is refused (quota of
  2 GiB). Its 48 uploads also go past the limit of 30 publishes per deck in 10 minutes.
- **The large audio deck** has about 28 000 audio files (about 400 MB) per version and several versions a
  month. Its archive is 350 MB compressed (the limit is 100 MB) and holds more than 20 000 files.
  Its `deck.json` is 17.2 MB (the limit is 16 MiB).

The hub's five current decks are small and are not affected.

## What exists today

- **The disk is already content-addressed.** `adapters/files/blob-store.ts` writes every file to
  `HUB_DATA_DIR/blobs/<sha256[:2]>/<sha256>`, read-only and shared by the whole hub. A release of
  The 16-language deck really uses about 28 MB of disk (the media once, plus 48 `deck.json` files).
  The 767 MB exist only in the quota's arithmetic.
- **The quota** (`authorStoredBytes` in `publish-store.ts`) adds up `size` over the file map of
  every version of every deck of the author, so it counts duplicates.
- **Versions keep their complete file map** (`versions.files`, a jsonb `path → {sha256, size}`).
  Serving (`serve.ts`) looks a file up by its path in the latest version's map, then streams the
  blob. Nothing is ever served by its hash.
- **Nothing is ever deleted.** No version and no blob is removed, so there is no garbage
  collector today.
- **The client** (`deckdock/cli/src/engrami/publish.py`, shared by the Action and the CLI, and
  vendored into the add-on) builds one tar.gz per edition with all of `deck.json` and `media/`, and
  posts the editions one by one. It does not retry on 429 or 503.
- **The checker** (`engrami check --non-strict`) requires every file listed in `media[]` to be
  present in `media/` with its `size` and `sha256`.
- **engrami/1** lists each media file in `media[]` as `{filename, sha256, size}`. `sha256` is 64
  lowercase hex characters, and the spec says it "is used for deduplication and verification". A
  file is at most 10 MiB, and an edition is at most 500 MiB.
- **The add-on** downloads `…/<edition>/media/<filename>`, checks the size and the sha256, and
  skips files it already recorded with the same sha256. It does not change.

## Goals

- A large audio deck (400 MB, 28 000 files, a 17 MB `deck.json`) can be published from GitHub
  Actions, and each new version uploads only its new media.
- The 16-language deck's 48 editions are published in one workflow run, and a release costs its
  `deck.json` files plus the media that changed.
- The quota counts each distinct file once per author.
- Old clients keep working unchanged.

## Non-goals

- Changing the add-on, serving, or the engrami/1 format.
- Deleting versions or decks. Their history stays as it is today.
- Lifting the format's own limits (10 MiB per file, 500 MiB per edition).
- A `deck.json` for the spec's 50 000 notes (about 78 MB for the large audio deck's shape). That needs a
  different way to check and parse, and is a separate project.

## Anti-goals

- An author must never be able to read another author's file, or learn that the hub holds it, by
  its hash.
- No file may be stored, or counted as held, under a hash its bytes do not have.
- A garbage collection must never delete a file that a version references.

## Approaches considered

- **A. Media sent separately, then light editions (chosen by the owner).** The client asks which
  of its media the hub lacks for this author, uploads those in chunks, and then sends each edition
  with `deck.json` only. This is the only approach that both avoids sending media again and gets
  around the per-upload ceiling.
- **B. A resumable, chunked upload per edition.** This removes the 100 MB ceiling, but the large audio deck would
  still send its 398 MB on every version unless A's "missing" query were added on top. It is more
  complex for the same result.
- **C. One archive per release, holding all editions.** This solves the 16-language deck's 48
  requests, but neither the large audio deck's size nor sending the media again.

## Design

### 1. Holdings: which author holds which file

There is a new collection, `media-holdings`: one row per (author, sha256), with `size`,
`createdAt`, `lastSeenAt` and `referenced` (a boolean). It has a unique index on (author, sha256),
an index on sha256, and is hidden from the admin **(my call)**.

- **A holding means the author proved they have the bytes.** It is created only when the hub
  received the file's bytes from that author and hashed them itself, in a media chunk or in an
  edition archive, or by the backfill from that author's existing versions (section 6).
- **`referenced = true`** once a version of one of the author's decks lists the file. Since
  versions are never deleted, a referenced holding is permanent.
- **Bulk writes use SQL** through drizzle, in batches, because 28 000 `payload.create` calls would
  be too slow. The collection exists for its schema and migration **(my call)**.
- **The disk does not change.** Blobs stay global and shared by every author. Two authors holding
  the same file still share one blob.

### 2. The quota

The quota is the sum of `size` over the author's holdings: referenced or not, each distinct
sha256 once. It includes `deck.json` blobs.

- **Each author pays for the files they hold, even ones another author also holds.** Deducting
  shared files would reveal that the hub already has them, which the anti-goals forbid.
- **Files sent ahead but not yet published count at once.** This bounds what can sit unreferenced
  until garbage collection.
- **The limit stays at 2 GiB.** The large audio deck is about 400 MB once, plus its new audio per version, and
  The 16-language deck is about 28 MB per release.
- **The edition check counts only new bytes.** It is `held + bytes of the edition not yet held >
  limit`.
- **A media chunk is checked before its files are kept.** It is refused (403) when it would take
  the author past the limit.
- **The pending-deck limit is unchanged:** 3 versions before an administrator's review.

### 3. The protocol

All three endpoints take the deck's publish token, like publishing today. A token is per deck, so
the holdings it reaches are those of the deck's author.

**3a. `POST /api/publish-missing`**

- **Request:** a JSON body `{"media": [{"sha256": "…", "size": n}, …]}`, with at most 50 000
  entries **(my call)**. The body is about 5 MB for 50 000 entries, so the route gets a
  `requests.bodyLimits` entry of 8 MB in `site.config.json` **(my call)**.
- **It is an ordinary JSON route, outside both stream routes (my call).** Traefik's rule for a
  stream route's public path is `Path(p) || PathPrefix(p/)` (`deploy/site_config.py`,
  `_path_rule`). Under `/api/publish-media/` the query would be rewritten to the stream route, and
  under `/api/publish/` it would be taken for an edition. `/api/publish-missing` matches neither.
- **Answer:** `{"missing": ["<sha256>", …]}`, the entries the author holds no holding for. The
  sizes are only checked to be within the format's bounds.
- **Scope:** the answer depends only on this author's holdings, never on the global blob store.
- **Side effect:** each entry the author already holds gets its `lastSeenAt` refreshed. This keeps
  a file sent ahead alive while a publish is in progress (section 5).
- **Path of the uploads:** they go to `/api/publish-media`, not to `/api/publish/media`, because
  `media` is a valid edition code and would collide with `POST /api/publish/<edition>`.

**3b. `POST /api/publish-media`**

- **Request:** a tar.gz body. Each entry is a regular file named by its sha256, at the archive's
  root.
- **Limits:**
  - 100 MB compressed, through a second `requests.streamRoutes` entry
    (`/api/envois/publish-media`, public `/api/publish-media`);
  - 20 000 files;
  - 10 MiB per file;
  - 500 MiB decompressed.
- **Extraction:** the same safe extraction as editions (`extract.ts`), with a flat layout.
- **Verification:** each file is hashed as it is written (`putBlob`). A file whose hash differs
  from its name refuses the whole chunk (422), and nothing from that chunk is recorded.
- **Quota:** checked before any holding is written.
- **Result:** the received files become holdings of the author, with `referenced = false`.
- **Answer:** `{"status": "stored", "received": n, "new": m, "errors": []}`. Refusals use the
  current `{where, message}` shape.
- **Hidden decks:** they are refused (410), as for publishing.
- **Concurrency:** uploads share the publish slots (the `semaphore`).

**3c. `POST /api/publish/<edition>` (existing)**

The archive may now omit any `media/<filename>` that `deck.json` lists and that the author holds.

- **After unpacking, before the checker,** the workspace reads `media[]` from `deck.json` with a
  bounded forward scan, the same technique as `declaredEdition` and without building the
  document. Entries whose file is in the archive are left alone.
- **For each other entry,**
  - its `filename` is validated against the spec's rules (non-empty, no `/` or `\`, not `.` or
    `..`) before anything is created;
  - the author must hold its sha256. If not, the publish is refused with 422 and the list of what
    is missing;
  - the blob is hard-linked into `media/<filename>` (the workspace and the blobs are on the same
    filesystem). A held sha256 whose blob file is gone is reported as missing, and the author's
    holding of it is deleted (referenced or not), so the next "missing" query asks for it again
    and the upload restores the blob.
- **The checker is unchanged.** It then sees a complete edition, verifies sizes and hashes as it
  does today, and enforces the 500 MiB per edition on the materialized total.
- **`files()`** builds the complete file map from the materialized directory, so `versions.files`,
  serving and `already_published` stay as they are.
- **`keep()`** stores only the files that came in the archive.
- **Recording the version,** in the same transaction:
  - the files of the archive are inserted as holdings, `referenced = true`;
  - the files that were linked are marked `referenced = true`.
  The transaction refuses to commit if one of the linked holdings no longer exists (section 5).
- **The 20 000-files-per-archive limit stays.** An edition may list more media than that, because
  the rest are linked.

### 4. Limits

| Limit | Today | Proposed |
| --- | --- | --- |
| Upload, compressed | 100 MB | 100 MB per request, for editions and media chunks alike |
| Files per archive | 20 000 | 20 000 per request; an edition may list more |
| `deck.json` | 16 MiB | **24 MiB (my call):** the large audio deck is 17.2 MB. This is tested first, before the rest of the work, with the checker (capped at 768 MiB per process) and `JSON.parse` on a 24 MiB worst-case file, with 2 slots in the 1.5 GB container. **Measured (26 Dec 2026, `tests/decks.deck-json-memory.check.ts`, macOS, Python 3.15, Node 24, two runs in parallel):** 24 MiB of the large audio deck's shape takes 148 MiB resident in the checker and about 160 MiB in Node; the worst case (`[[],[],…]`) takes 680 MiB in the checker and 850 MiB in Node (351 MiB of heap, under the default 864 MiB heap of a 1.5 GB container). Two worst cases side by side need 1.4 to 1.7 GB, more than the container's 1.5 GB minus 256 MiB. **The check fails, so a `deck.json` over 16 MiB takes both publish slots and runs alone (weighted slot, code only).** The 768 MiB address-space cap could not be exercised on macOS (it cannot lower RLIMIT_AS): a worst case may stop with `CheckerOutOfMemory` (422) on Linux. |
| Edition publishes per deck | 30 / 10 min | **120 / 10 min (my call):** a light edition costs one checker run. The 2 slots still bound the load. |
| Media chunks per deck | — | 30 / 10 min (my call) |
| "Missing" queries per deck | — | 60 / 10 min (my call) |
| Traefik, per IP | 30/min, burst 10 | **Unchanged:** the client paces itself and honours `Retry-After`. |

### 5. Garbage collection

A new task of the decks module, `decks-media-gc`, runs daily **(my call: 04:00 UTC)** in the
`decks` queue.

- **A blob is never unlinked while an upload may be relying on it (my call).** The work from
  `putBlob` up to the holding insert (media chunks, and `keep()` with the record of an edition)
  takes a shared Postgres advisory lock. The collection's unlinking steps (2 and 4 below) take the
  same lock exclusively. Uploads therefore wait only during those steps, once a day at 04:00.
  Without this lock, an upload could find the blob still present, drop its own copy, and then
  insert a holding for a blob the collection had just unlinked.

0. **It re-runs the migration's backfill** (idempotent) first, under the exclusive lock. During
   a deploy, the old container can record a version after the migration ran, without holdings;
   its files would otherwise look unused. The inserted count is logged with the others, and so is
   how long the collection held the lock.
1. **It deletes the holdings that nobody uses,** in one statement: `referenced = false AND
   lastSeenAt < now − 7 days`, returning their sha256.
2. **It deletes the blobs that are no longer needed.** For each of those sha256, if no holding
   remains for any author, it unlinks the blob. The deletion of holdings (step 1) and the record
   transaction (section 3c) take the same advisory lock. A version can therefore never be recorded
   against a holding the collection just removed: that record fails, and the publish is retried
   once and then reported.
3. **Hard links protect a publish in progress.** A blob linked into a workspace keeps its bytes
   even if the collection unlinks it. The record still fails in that case, so no version points to
   a missing blob.
4. **It sweeps orphan blobs once a day.** These are blob files without any holding, left by a
   crash between `putBlob` and the holding insert, and older than 24 hours. The sweep walks
   `blobs/` **(my call)**.
5. **It never touches a referenced holding,** nor any sha256 present in a `versions.files` map.
   This is a second check, by query, before each unlink.

### 6. Migration

- **The database migration** creates `media_holdings`.
- **It then backfills the table in SQL** from `versions.files`: for each (author, sha256), the
  size, `referenced = true` and `lastSeenAt = now()`.
- **No file moves on disk,** and serving does not change.
- **The quota switches** to the holdings in the same release.
- **The migration test** builds versions with shared files across two decks and two authors, runs
  the migration, and checks the holdings and the quotas.

### 7. Security

- **The hash is verified on reception.** It is recomputed while the file is written (media
  chunks, edition archives), and again by the checker on the materialized edition.
- **There is no existence oracle.** "Missing" answers per author. A file another author holds is
  reported as missing, so it must be uploaded, which proves possession. The disk then keeps the
  one blob, and the answer is the same whether the blob existed or not.
- **There is no read by hash.** Serving resolves paths in a version's file map, as today. A hash
  gives access to nothing.
- **No path is built from untrusted input.** Linked filenames are validated before linking, chunk
  entry names must match the hash pattern, and `blobPath` keeps refusing anything else.

### 8. Compatibility

- **Old clients** still send full archives. Those work, their files become holdings, and the
  quota counts each file once.
- **The add-on, serving, `index.json` and the format** do not change.
- **`docs/publish-to-the-hub.md`** (in `deckdock`) and the hub's README document the new
  endpoints, the limits and the quota.

### 9. What changes on the `deckdock` side (a separate PR, after this one)

- **`publish.py`, per run:**
  1. collect the distinct media of all editions;
  2. ask the hub which are missing;
  3. upload those in chunks of at most 90 MB compressed and 20 000 files;
  4. post each edition without the media the author held before the run or just uploaded.
- **Retries:** honour `Retry-After` on 429 and 503, with a bounded number of attempts and a total
  wait **(my call: 5 attempts, 15 minutes at most)**.
- **Old hubs:** fall back to full archives when the hub answers 404 to `missing`.
- **Vendored copy:** refresh the add-on's copy (`addon/scripts/vendor.py`).
- **Docs:** update `docs/publish-to-the-hub.md`.

### 10. Files touched in the hub

These are all in Engrami's own files:

- `src/modules/decks/**`:
  - the holdings collection;
  - `publish.ts`, `publish-store.ts` and `workspace.ts`;
  - a new media use case, its HTTP route and its store;
  - the GC task in `module.ts`;
  - `quotas.ts`;
- `src/app/(frontend)/api/envois/publish-media/route.ts` and `src/app/(frontend)/api/publish-missing/route.ts`;
- `site.config.json` (`streamRoutes`, `bodyLimits`);
- a migration in `src/migrations/`;
- tests.

PR #22 also touches `publish.ts`, `module.ts`, `composition.ts`, `server.ts` and
`src/migrations/index.ts`. Expect small conflicts there, mostly list entries.

- **The branch starts from `origin/main` (my call).** Whichever PR merges first, the other one
  rebases.
- **The migration is named `20261229_000000_media_holdings` (my call),** after PR #22's last one,
  and depends on none of its tables. It runs correctly in either order of merge.

No kit file changes, if `requests.streamRoutes` accepts a second entry and Traefik's rewrite for
`public` paths follows it. If it does not, a request goes to the 00 instead of a patch.

## Left to the builder

- Names of types and functions.
- Batch sizes of the SQL writes.
- The exact wording of the messages.
- The structure of the tests.
