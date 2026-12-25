# Catalogue at scale Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the catalogue's whole-table query with an indexed read model, add tags on decks (author, community, moderation), a « Relevant » ranking, filters, keyset pagination, tag pages and a dynamic sitemap, so the catalogue keeps working at 1M+ decks.

**Architecture:** Tags are Payload collections of the decks module. Two read models, `catalogue_entries` and `tag_counts`, are plain PostgreSQL tables created by a decks-module migration and kept up to date synchronously per deck on every write path, plus an hourly task for counters and scores. The application talks to them through a new `CatalogueIndex` port; the PostgreSQL adapter is the only implementation. Pages keep plain GET forms (no client JS needed to browse).

**Tech Stack:** Next.js 16, Payload 3.90, PostgreSQL (`pg_trgm`, `tsvector`, GIN, ICU collation), the site-starter kit (`a4e4351`+), node:test, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-25-catalogue-at-scale-design.md`

## Global Constraints

- Kit files stay exactly as the kit ships them. Engrami's code goes in `src/modules/decks/**`, `src/site/**`, `site.config.json` and site tests. A missing extension point is reported to the kit's orchestrator (« 00 Telasora »), never patched locally.
- Hexagonal layout: no HTML in `domain/` or `application/` (`tests/architecture.test.ts`); API route files under `src/app/(frontend)/api` only re-export module handlers; every new route file is listed in `module.ts` `routes`.
- Tags: author tags **1–5, required at creation**; total shown tags per deck **≤ 10**; a community tag is shown when the author accepts it or when **3 distinct followers** propose it; a follower proposes **≤ 3** tags per deck; proposals rate-limited **20 per customer per hour**.
- Tag slug: `^[a-z0-9]+(-[a-z0-9]+)*$`, **2–40** characters, derived by NFKD fold + accents stripped + lower case + runs of non-alphanumerics → `-`.
- Active follower: a distinct customer following any edition, **not the deck's author**, with a `device_tokens.last_used_at` within **90 days**.
- Bayesian rating: `(C·m + Σstars) / (C + n)`, `C = 10`, `m` = site-wide mean of visible ratings.
- Score: `1.0·ln(1+active_followers) + 0.5·ln(1+followers) + 0.8·(rating_bayes − m)·min(1, n/10) + 0.3·exp(−days_since_update/365)`.
- Page size **20**; total exact up to **10,000**, shown as « more than 10,000 » above; text search ranks within the first **1,000** candidates in score order.
- Query budget: a catalogue or tag page under **50 ms** on the CI runner against **200,000** seeded entries.
- No new personal data. The format `engrami/1`, the checker, the Action and the add-on do not change.
- Hub `AGENTS.md`: no commit without the owner's explicit yes for that action; the full `pnpm test` runs once, through the Telasora gate (`pnpm -s machine demander --tests` … `TEST_SUITE_LOCK=off pnpm test` … `pnpm -s machine rendre --tests`), just before asking to commit or push.

## Review Focus

1. **A deck changing status** (approved → hidden → approved, pending with tags) must add, remove and re-add its `catalogue_entries` row; a hidden deck must never appear in a list, a tag page, a count or the sitemap.
2. **Merging tag A into B on a deck that already has B** must not duplicate the row nor exceed the cap; proposals for A move to B or are dropped, never double-counted toward the threshold.
3. **A deck whose author account was deleted** keeps its tags; the auto-show rule still works; author-only actions refuse cleanly.
4. **Keyset pagination with ties and with filters**: two decks with the same score/name/date are neither skipped nor repeated across pages; a tampered or stale cursor falls back to page one instead of erroring.
5. **Search input that is empty, only punctuation, very long (>100 chars) or a tsquery syntax** (`a & | !b`, quotes) must not throw: `websearch_to_tsquery` with a folded, capped string; empty means browse.

Each line has its test in the owning task (marked « Review Focus n »).

---

### Task 1: Tags collections and their migration

**Files:**
- Create: `src/modules/decks/adapters/payload/Tags.ts`, `DeckTags.ts`, `TagProposals.ts`, `DeckTagBlocks.ts`
- Modify: `src/modules/decks/module.ts` (collections, migrations list), `src/payload-types.ts` (generated)
- Create: `src/migrations/20261228_000000_tags.ts` (+ `.json` snapshot, via `pnpm db:migrate:create tags`)
- Test: `tests/decks.tags.config.test.ts`

**Interfaces:**
- Produces: collections `tags` (`slug` unique text, `label` text, `mergedInto` rel tags nullable, `bannedAt` date nullable), `deck-tags` (`deck` rel, `tag` rel, `source` select `author|community`, unique `(deck, tag)`), `tag-proposals` (`deck`, `tag`, `customer` rel customers, unique `(deck, tag, customer)`), `deck-tag-blocks` (`deck`, `tag`, unique `(deck, tag)`). Access: read public for `tags` and `deck-tags`; writes through the module's use cases only (`access: () => false` for direct API writes except admins on `tags`).

- [ ] **Step 1:** Write `tests/decks.tags.config.test.ts`: assert each collection's slug, the unique indexes, that `deck` relations cascade on deck delete (`SchemaComplement` `onDelete: 'cascade'`), and that customers deletion cascades `tag-proposals` (account deletion, see `adapters/payload/account-deletion.ts`).
- [ ] **Step 2:** Run `node --import tsx --test tests/decks.tags.config.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3:** Write the four collections and register them in `module.ts`; add `onDelete` complements; extend `account-deletion.ts` so a deleted customer's proposals are removed.
- [ ] **Step 4:** `PAYLOAD_SECRET=… DATABASE_URL=postgresql://x:x@127.0.0.1:1/x pnpm -s generate:types` then `pnpm -s db:migrate:create tags` (dummy env as in earlier migrations); add `20261228_000000_tags` to `module.ts` `migrations` and `src/migrations/index.ts`.
- [ ] **Step 5:** Run the test and `node --import tsx --test tests/migrations-cliche.check.ts` — Expected: PASS.
- [ ] **Step 6:** Commit (after the owner's yes): `feat(decks): tags collections`.

### Task 2: The read-model migration and the snapshot check (kit decision point)

**Files:**
- Create: `src/migrations/20261228_000100_catalogue_read_model.ts` (no `.json` change: the Payload snapshot must stay byte-identical to Task 1's)
- Modify: `module.ts` migrations list, `src/migrations/index.ts`
- Test: `tests/decks.catalogue-schema.integration.ts`

**Interfaces:**
- Produces: tables `catalogue_entries` and `tag_counts` with the columns of the spec's « Data » table (`deck` integer PK FK `decks(id) ON DELETE CASCADE`, `handle`, `deck_id`, `editions jsonb`, `languages text[]`, `tags text[]`, `license`, `notes int`, `size bigint`, `followers int`, `active_followers int`, `rating_count int`, `rating_avg numeric`, `rating_bayes numeric`, `created_at timestamptz`, `updated_at timestamptz`, `score double precision`, `search tsvector`, `search_text text`, `name text`, `name_key text COLLATE "und-x-icu"`); `tag_counts(tag text PK, label text, decks int, followers int)`; `catalogue_meta(key text PK, value jsonb)` for `m` and the languages list. Indexes exactly as the spec lists, each sort index ending with `deck`.

- [ ] **Step 1:** Write `tests/decks.catalogue-schema.integration.ts` (run with `payload run` against the suite's migrated database): assert the three tables, `pg_trgm` installed, and every index name exists (`pg_indexes`).
- [ ] **Step 2:** Run it in the database stage — Expected: FAIL (tables missing).
- [ ] **Step 3:** Write the migration's `up` (`CREATE EXTENSION IF NOT EXISTS pg_trgm`, tables, indexes) and `down` (drop in reverse). Use `payload.db.drizzle.execute(sql…)` as other raw-SQL migrations do.
- [ ] **Step 4:** Run `tests/decks.catalogue-schema.integration.ts` and `tests/migrations-cliche.check.ts` and `tests/migrations.integration.ts` — Expected: PASS.
- [ ] **Step 5 (decision):** If the cliché or migrations check reports the new tables as drift, **do not touch the check**: stop, report to the kit's orchestrator (« a list of tables outside Payload ignored by the check », agreed 2026-12-25), and continue with Task 3 while waiting; resume this step when the kit sha lands. Record the outcome as a ledger `Ruling:` line.
- [ ] **Step 6:** Commit (after the owner's yes): `feat(decks): catalogue read model tables`.

### Task 3: Domain — tags, rules and ranking

**Files:**
- Create: `src/modules/decks/domain/tags.ts`, `src/modules/decks/domain/ranking.ts`
- Test: `tests/decks.tags.test.ts`, `tests/decks.ranking.test.ts`

**Interfaces:**
- Produces:
  - `tagSlug(label: string): Result<TagSlug, 'too_short' | 'too_long' | 'invalid'>`
  - `MAX_AUTHOR_TAGS = 5`, `MIN_AUTHOR_TAGS = 1`, `MAX_SHOWN_TAGS = 10`, `MAX_PROPOSALS_PER_DECK = 3`, `AUTO_SHOW_THRESHOLD = 3`
  - `validateAuthorTags(labels: readonly string[]): Result<TagSlug[], TagError>` (dedupes by slug)
  - `proposalOutcome(input: { proposers: number; blocked: boolean; banned: boolean; shownCount: number; alreadyShown: boolean }): 'show' | 'wait' | 'refuse'`
  - `bayesian(input: { sum: number; count: number; mean: number }): number`
  - `relevance(input: { activeFollowers: number; followers: number; ratingBayes: number; ratingCount: number; mean: number; daysSinceUpdate: number }): number`
  - `encodeCursor(sort: CatalogueSortKey, key: CursorKey): string`, `decodeCursor(sort, raw: string): CursorKey | null`

- [ ] **Step 1:** Write the tests with the spec's exact values: `tagSlug('JLPT N5') → 'jlpt-n5'`, `tagSlug('Japonais ') → 'japonais'`, `tagSlug('é') → too_short`, 41 chars → too_long, `'--'` → invalid; `validateAuthorTags([])` → `too_few`, 6 distinct → `too_many`, `['A','a']` → one slug; `proposalOutcome` cases for 2/3 proposers, blocked, banned, cap reached (`wait`), already shown; `bayesian({sum:5,count:1,mean:4}) ≈ 4.0909`; `relevance` ordering cases (finished deck with 100 active followers and 3-year-old update ranks above an updated deck with 0 active followers; a single 5★ review does not beat 200 reviews at 4.6); cursor round-trip and `decodeCursor('garbage') → null` (Review Focus 4).
- [ ] **Step 2:** Run — Expected: FAIL.
- [ ] **Step 3:** Implement the pure functions (`foldSearch` from `domain/search.ts` for the fold; cursor as base64url JSON of the sort key fields and `deck`, validated on decode).
- [ ] **Step 4:** Run — Expected: PASS.
- [ ] **Step 5:** Commit (after the owner's yes).

### Task 4: Tags use cases and store

**Files:**
- Create: `src/modules/decks/application/tags.ts`, `src/modules/decks/adapters/payload/tags-store.ts`
- Modify: `src/modules/decks/application/ports.ts`, `src/modules/decks/application/decks.ts` (`createDeck`), `src/modules/decks/composition.ts`, `src/modules/decks/server.ts`
- Test: `tests/decks.tags-usecases.test.ts` (fake store), `tests/decks.tags.integration.ts`

**Interfaces:**
- Consumes: Task 3's functions; Task 5's `CatalogueIndex.upsertDeck(deck)` (inject; in this task a no-op fake is fine, wired in Task 6).
- Produces `TagsStore` port (`resolve(slug)` following `mergedInto`, `ensure(slug, label)`, `shownTags(deck)`, `setShown(deck, tags, source)`, `removeShown(deck, tag)`, `block(deck, tag)`, `isBlocked`, `propose(deck, tag, customer)`, `proposers(deck, tag)`, `clearProposals(deck, tag)`, `proposalsOf(deck)`, `merge(from, into)`, `ban(tag)`, `autocomplete(prefix, limit)`) and `tagsUseCases(deps)` with:
  - `setAuthorTags(customerId, deckId, labels)`; `createDeck(deps, customerId, deckId, labels)` now requires labels (new `DecksError('invalid_tags')`).
  - `propose(customerId, handle, deckId, label)` — follower only, not author, `≤ 3` per deck, rate limit 20/h (reuse `windowRateLimiter`).
  - `accept`, `reject`, `remove(…, { block: boolean })` — author only.
  - `merge(from, into)`, `ban(tag)`, `removeFromDeck` — administrator only (`moderatorFrom`).
  - Every change calls `index.upsertDeck(deck)`.

- [ ] **Step 1:** Write `tests/decks.tags-usecases.test.ts` against an in-memory fake store: each rule of the Global Constraints, the cap, auto-show at the 3rd proposer, block prevents re-proposal, banned refuses, merge into an already-present tag (Review Focus 2), deleted author (`customerId: null`) still auto-shows and refuses author actions (Review Focus 3).
- [ ] **Step 2:** Run — Expected: FAIL.
- [ ] **Step 3:** Implement `application/tags.ts`, then `adapters/payload/tags-store.ts` (transactions via `transaction-db.ts`; `merge` rewrites `deck-tags`/`tag-proposals` with `ON CONFLICT DO NOTHING` and deletes leftovers in one transaction).
- [ ] **Step 4:** Write and run `tests/decks.tags.integration.ts` (database stage) for the store's concurrency: two simultaneous 3rd proposals show the tag once; merge under existing rows.
- [ ] **Step 5:** Update `createDeck` callers and tests (`tests/decks.integration.ts`, `decks.http.ts`, e2e author journey) to pass tags. Run unit + affected tests — Expected: PASS.
- [ ] **Step 6:** Commit (after the owner's yes).

### Task 5: `CatalogueIndex` port and PostgreSQL adapter

**Files:**
- Create: `src/modules/decks/application/catalogue-index.ts` (port + types), `src/modules/decks/adapters/payload/catalogue-index.ts`
- Test: `tests/decks.catalogue-index.integration.ts`

**Interfaces:**
- Produces:
  - `CatalogueIndex.upsertDeck(deck: RecordId): Promise<void>` — rebuilds that deck's row from the source tables (deletes it when the deck is not approved; Review Focus 1).
  - `removeDeck(deck)`, `rebuildAll(batchSize = 1000)`, `refreshCounters(batchSize = 1000)` (active followers, `m`, ratings, score, `tag_counts`, languages list).
  - `query(input: { text: string; tags: TagSlug[]; languages: string[]; license: string | null; size: SizeBucket | null; sort: CatalogueSortKey; after: CursorKey | null; before: CursorKey | null; limit: number }): Promise<{ rows: CatalogueRow[]; total: number | 'many'; next: CursorKey | null; previous: CursorKey | null }>`
  - `topTags(limit)`, `tagInfo(slug)`, `languages()`.
  - `CatalogueSortKey = 'relevant' | 'followers' | 'rating' | 'newest' | 'updated' | 'name' | 'size'`; `SizeBucket = 'small' | 'medium' | 'large'` **(builder's call on thresholds; document them in the adapter)**.

- [ ] **Step 1:** Write `tests/decks.catalogue-index.integration.ts`: seed decks with the existing `tests/support/catalogue-seed.ts`; assert `upsertDeck` mirrors source data; hidden deck removed and re-added (Review Focus 1); each sort's order with ties across two pages, no skip, no repeat (Review Focus 4); filters combine; search with empty, punctuation-only, 150-char and `a & | !b` input never throws and empty browses (Review Focus 5); trigram fallback finds `verbes irreguliers` for `verbs irreguliers`; total `'many'` above 10,000 (seed by SQL `generate_series`).
- [ ] **Step 2:** Run — Expected: FAIL.
- [ ] **Step 3:** Implement the adapter with raw SQL (`sql` from `@payloadcms/db-postgres`). Keyset: `WHERE (sort_key, deck) < ($key, $deck)` per sort direction; text search: `WITH c AS (SELECT … WHERE search @@ websearch_to_tsquery('simple', $q) AND filters ORDER BY score DESC, deck LIMIT 1000) SELECT … ORDER BY ts_rank(search, q) DESC, score DESC, deck`; capped total `SELECT count(*) FROM (… LIMIT 10001)`.
- [ ] **Step 4:** Run — Expected: PASS.
- [ ] **Step 5:** Commit (after the owner's yes).

### Task 6: Keep the read model up to date on every write path

**Files:**
- Modify: `application/publish.ts` (after a version is stored), `adapters/payload/Decks.ts` or `application/review.ts` (status changes), `application/follows.ts` (add/remove), `adapters/payload/Ratings.ts` `afterChange` and review moderation, `application/tags.ts` (already calls it), `composition.ts`
- Modify: admin approval (`admin/ReviewActions.tsx` / `application/review.ts`): refuse approving a deck with no author tag (`DecksError('missing_tags')`), message in `review-messages.ts`
- Test: extend `tests/decks.catalogue-index.integration.ts`, `tests/decks.review.test.ts`

**Interfaces:**
- Consumes: `CatalogueIndex.upsertDeck` (Task 5). Per-deck counters (`followers`, `rating_*`) are recomputed inside `upsertDeck` by indexed lookups on that deck only.

- [ ] **Step 1:** Write tests: after publish, approve, hide, unhide, follow, unfollow, new review, hidden review, tag change — the row equals what `rebuildAll` would produce for that deck (compare the two). Approval without tags refuses.
- [ ] **Step 2:** Run — Expected: FAIL.
- [ ] **Step 3:** Call `index.upsertDeck(deck)` at each point (inside the same request; failures are logged and the row is repaired by the hourly task, never failing the user's action) **(my call, consistent with the spec's « synchronously », to be ruled if a path is transactional)**.
- [ ] **Step 4:** Run — Expected: PASS.
- [ ] **Step 5:** Commit (after the owner's yes).

### Task 7: Hourly refresh and rebuild tasks

**Files:**
- Modify: `src/modules/decks/module.ts` (`tasks`)
- Test: `tests/decks.catalogue-tasks.test.ts`

**Interfaces:**
- Produces tasks `decks-catalogue-refresh` (`schedule: [{ cron: '15 * * * *', queue: 'decks' }]`, calls `refreshCounters`) and `decks-catalogue-rebuild` (no schedule; queued by the migration of Task 11 and by an admin).

- [ ] **Step 1:** Test the task definitions (slug, schedule, queue, handler calls the index) as `decks.ratings.config.test.ts` does for existing tasks.
- [ ] **Step 2–4:** Fail, implement, pass.
- [ ] **Step 5:** Commit (after the owner's yes).

### Task 8: Catalogue application on the index

**Files:**
- Modify: `src/modules/decks/application/catalogue.ts` (`catalogue`, `recentDecks`, new `tagPage`, `CataloguePage` shape: `sort`, `filters`, `next`/`previous` cursors, `total: number | 'many'`, `topTags`); remove `CatalogueStore.search` and `languages` and their SQL in `catalogue-store.ts`
- Test: `tests/decks.catalogue.test.ts` (new, fake index), update `tests/decks.catalogue.http.ts`, `tests/decks.catalogue.ui.test.tsx`

**Interfaces:**
- Produces: `catalogue(deps, { q, tags, lang, license, size, sort, after, before, locale })`, `tagPage(deps, { slug, …same })` returning `{ kind: 'tag', page } | { kind: 'redirect', slug } | { kind: 'missing' }`. URL params: `?q=&tag=a&tag=b&lang=&license=&size=&sort=&after=|before=`. Unknown sort → `relevant`; invalid cursor → first page.

- [ ] **Step 1–4:** Tests first (fake `CatalogueIndex`): param parsing, defaults, merged slug redirect, missing tag, cards still show the edition in the visitor's language (`defaultEdition` over `row.editions`). Then implement. Pass.
- [ ] **Step 5:** Commit (after the owner's yes).

### Task 9: Pages

**Files:**
- Modify: `ui/CatalogueView.tsx`, `ui/CataloguePage.tsx`, `ui/components/CatalogueDeckCard.tsx` (tags), `ui/DeckView.tsx` (tags, « Suggest a tag », author's pending proposals), `ui/NewDeckDialog.tsx` + `NewDeckForm.tsx` (tag input 1–5, required), `ui/AuthorDeckView.tsx` (edit tags), `ui/actions.ts`, `catalogue-messages.ts`, `messages.ts`
- Create: `ui/TagPage.tsx`, `ui/TagInput.tsx` (text field + progressive autocomplete), `src/app/(frontend)/[locale]/decks/tag/[slug]/page.tsx`, autocomplete endpoint `src/app/(frontend)/api/tags/route.ts` (re-export from `adapters/http/tags-routes.ts`)
- Admin: `tags` collection admin (list, `mergedInto`, `bannedAt` fields) with an `afterChange` that runs `merge`/`ban` through the use cases
- Test: `tests/decks.catalogue.ui.test.tsx`, `tests/decks.tags.ui.test.tsx`, `tests/e2e/decks-catalogue.spec.ts`, `tests/e2e/decks-author.spec.ts`

- [ ] **Step 1:** UI tests first: catalogue renders sort select with the seven sorts (« Pertinents » default), tag chips, filters as GET fields, prev/next links with cursors, « more than 10,000 »; tag page heading and count; deck page shows tags and the suggest form only to followers; author sees proposals with accept/reject; creation form refuses 0 and 6 tags. FR and EN copy in `messages.ts`/`catalogue-messages.ts`.
- [ ] **Step 2–4:** Fail, implement within the existing design system (`@ds/primitives/*`), pass. The theme contrast and architecture tests must stay green.
- [ ] **Step 5:** Browser journeys: browse with filters and pages without JS (`javaScriptEnabled: false` context), propose a tag as a follower, accept as the author, merge as admin.
- [ ] **Step 6:** Commit (after the owner's yes).

### Task 10: Dynamic sitemap

**Files:**
- Create: `src/modules/decks/adapters/http/sitemap-routes.ts`, `src/app/(frontend)/decks-sitemap.xml/route.ts` and `src/app/(frontend)/decks-sitemap/[page]/route.ts` (re-exports), listed in `module.ts` routes
- Modify (after the kit's series 11 lands, `robots.sitemaps`): `site.config.json` `"robots": { "disallow": […], "sitemaps": ["/decks-sitemap.xml"] }`
- Test: `tests/decks.sitemap.test.ts`, assertion in `tests/decks.catalogue.http.ts`

**Interfaces:**
- Produces: a sitemap index listing pages of 50,000 addresses; each page lists approved deck pages (`/fr/d/…`, `/en/d/…`) and tag pages with at least one deck, paged by keyset over `catalogue_entries` / `tag_counts`. Not listed when `publicIndexing()` is false.

- [ ] **Step 1–4:** Tests first (index structure, 50,000 cap with a seeded count via a small page size injected in tests, hidden decks absent — Review Focus 1), implement, pass.
- [ ] **Step 5:** When the kit sha with `robots.sitemaps` is given by the 00: run the kit update procedure (copy the engine, `pnpm starter:update --to <sha>`), set `robots.sitemaps`, assert `robots.txt` lists both sitemaps. Until then, note in the PR that the sitemap must be declared in the search consoles.
- [ ] **Step 6:** Commit (after the owner's yes).

### Task 11: Existing data

**Files:**
- Create: `src/migrations/20261228_000200_catalogue_backfill.ts` (data only)
- Test: `tests/migrations.integration.ts` coverage via the suite; `tests/decks.backfill.test.ts` for the tag list

**Interfaces:**
- Produces: tags for the five published decks (proposed by Claude, reviewed by the owner in the PR): `french-geography` → `geography`, `france`, `maps`; `art-history` → `art-history`, `painting`, `art`; `nature` → `nature`, `biology`, `plants`, `animals`; `wset3-wine` → `wine`, `wset`, `certification`; `diving-theory` → `diving`, `scuba`, `ffessm`, `french`. Then queues `decks-catalogue-rebuild`.

- [ ] **Step 1–4:** Test the backfill maps only existing decks and is idempotent; implement; pass.
- [ ] **Step 5:** Commit (after the owner's yes).

### Task 12: Scale check

**Files:**
- Create: `tests/decks.catalogue-scale.integration.ts`, added to the database stage in `tests/site-suite.mjs`

- [ ] **Step 1:** Seed 200,000 `catalogue_entries` with `generate_series` (varied tags, languages, scores, names), `ANALYZE`, then for each query shape (browse each sort, one tag, two tags + language, text search common and rare, trigram fallback, deep keyset page) assert `EXPLAIN (FORMAT JSON)` uses the expected index (no `Seq Scan` on `catalogue_entries` except text-search candidate capping) and median of 5 runs `< 50 ms`.
- [ ] **Step 2:** Run — Expected: PASS (if not, fix indexes or queries; record any budget change as a `Ruling:`).
- [ ] **Step 3:** Commit (after the owner's yes).

### Task 13: Legal check, docs and release

- [ ] **Step 1:** Re-read `src/site/legal-texts.ts` terms: if public contributions do not already cover tag proposals, add one sentence through the legal texts migration pattern (as `20261228_000000_legal_texts_google`), with its test.
- [ ] **Step 2:** Update the guide pages that describe publishing (`content/guide/*/publier-avec-github.md`, `publish-with-github.md`): tags are chosen when creating the deck.
- [ ] **Step 3:** Full suite through the Telasora gate; ask the owner before committing, pushing and opening the PR; merge only on the owner's yes (production deploy).
