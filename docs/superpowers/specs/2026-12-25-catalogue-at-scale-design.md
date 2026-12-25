# Catalogue at scale — design

Status: decided with the owner on 2026-12-25, awaiting the owner's approval of this document.
Split between Engrami and the kit agreed with the kit's orchestrator on 2026-12-25: everything in
Engrami, except a configured extra sitemap line in `robots.txt` (small kit series), and possibly a
list of tables ignored by the snapshot check if the first step shows it is needed.
Lines marked **(my call)** were filled in by Claude and are open to correction.

## Intent

Rebuild the public deck catalogue so that it still works in ten years with a million decks or
more, and so that a visitor can sort and narrow decks well. The owner's words: « un système robuste
qui marchera encore dans 10 ans avec 1M+ decks », « pouvoir bien trier les decks ».

Today the catalogue is fine for five decks and would not survive growth: every catalogue page reads
every approved deck, its editions and its latest version, unpacks JSON metadata, aggregates all
ratings and all follows, sorts in memory of the query, and counts the total. Search is a substring
match (`strpos`) on a JSON field with no index; pagination is by offset. There is no way to group
decks: no category, no tag on decks (only Anki note tags inside deck files, not extracted).

## Goals

- **Tags on decks**, from three sources:
  1. **The author**, when creating the deck on the hub (required: at least 1, at most 5), editable
     later from the author space.
  2. **Followers propose tags**; a proposed tag is shown when the author accepts it, or
     automatically once **3 distinct followers** propose it.
  3. **The author can remove or block** any tag on their deck at any time; a blocked tag cannot be
     proposed again on that deck.
- **A shared vocabulary**: tag input autocompletes from tags that already exist on the site. Site
  moderation (administrators) can **merge** a tag into another (synonyms) and **ban** a tag
  site-wide (abuse, spam).
- **Tag pages**: each tag has a public page listing its decks, crawlable and listed in the sitemap.
  The catalogue shows the most followed tags as entry points.
- **Sorting**: default **« Relevant »** score (below), plus explicit sorts: most followed, best
  rated, newest, recently updated, name, size.
- **Filters**, combinable: tag(s), language (« has an edition in my language »), licence, size.
- **Text search** that uses an index, tolerant of accents and of small typos.
- **Scale**: a catalogue or tag page answers from indexes only, with no work proportional to the
  number of decks, ratings or follows; it stays fast at 1M decks and keeps working at 10M.
- **Stable for ten years and free**: PostgreSQL only, no new service.

## Non-goals

- A fixed category tree (decided: tags only, no categories above them).
- A dedicated search engine (Meilisearch, Typesense, OpenSearch) now. The design leaves room to add
  one later behind a port, rebuilt from PostgreSQL.
- Editorial collections, « similar decks », personalised recommendations: later, on top of this.
- Tags in the `engrami/1` format, the checker, the GitHub Action or the add-on: none of them change.
- Extracting Anki note tags from deck files as deck tags.
- Page caching / CDN: not needed yet; possible later without design changes.

## Anti-goals

- A catalogue page whose cost grows with the number of decks, ratings or follows.
- A ranking that buries a finished deck that people still use (e.g. a capitals list that no longer
  changes).
- A ranking that a single 5★ review, a burst of fake follows, or an author's own activity can push
  to the top.
- Tags as an advertising surface: no unlimited tags, no tags unrelated to the deck kept against
  the author's will.
- Any new personal data: no tracking of who looks at what; the « active follower » signal reuses
  data the hub already keeps (below).

## Constraints

- Hub stack: Next.js 16, Payload 3.90, PostgreSQL, the site-starter kit. Kit files are kept exactly
  as the kit ships them; Engrami's needs live in the decks module and site files
  (`src/modules/decks/**`, `src/site/**`, `site.config.json`, site tests). A missing extension
  point is reported to the kit's orchestrator, not patched locally.
- Hexagonal module layout already in place: domain / application / adapters / ui, with ports; the
  architecture test forbids HTML in domain and application and requires API route files to only
  re-export module handlers.
- Migrations are Payload migrations in `src/migrations/`, with the latest snapshot holding the whole
  schema (`tests/migrations-cliche.check.ts`).
- Legal: nothing here adds personal data; the privacy policy needs no change **(my call)**: tags and
  proposals are public contributions like reviews, already covered by the terms' contributions
  section. To be checked when writing the plan; if the terms need a line, it goes through the legal
  texts migration pattern (`src/site/legal-texts.ts`).
- Each merge into the hub's `main` deploys production.

## Approaches considered

1. **PostgreSQL only, with a denormalised catalogue table** (chosen). One row per approved deck with
   real indexed columns, kept up to date at publish time and by a periodic job; GIN indexes on tags
   and languages, `tsvector` for text, `pg_trgm` for typos; keyset pagination; a tag counts table.
   Free (PostgreSQL licence), one system to back up and upgrade, 30 years of stability, comfortable
   at 1M rows. Weaker typo tolerance and text relevance than a dedicated engine.
2. **PostgreSQL + a dedicated search engine** (Meilisearch / Typesense). Better typo tolerance and
   facets out of the box; but one more service on the VPS, a sync that can drift, major-version
   reindexing (Meilisearch), and an operations burden for a single maintainer over ten years.
   Rejected for now; kept possible behind the port.
3. **Pre-computed / cached pages**. Not an alternative but a later complement to 1.

The owner chose 1 on 2026-12-25, after asking which option was the most stable over ten years and
free.

## Design

### Data

**`catalogue_entries`** — one row per **approved** deck (pending and hidden decks have no row, so
every catalogue query is already restricted to public decks). Columns **(my call on names)**:

| Column | Meaning |
| --- | --- |
| `deck` (PK, FK decks) | the deck |
| `handle`, `deck_id` | public address parts, for links and the tie-break |
| `name`, `description` | from the latest version of the edition used for display (see below) |
| `icon`, `license`, `homepage` | from the same summary |
| `languages` `text[]` | primary language subtags of all editions (`fr`, `en`, `ja`…), lower case |
| `tags` `text[]` | the deck's **shown** tags (canonical slugs, after merges) |
| `notes` `int`, `size` `bigint` | of the display edition's latest version |
| `followers` `int` | distinct followers of any edition |
| `active_followers` `int` | followers with an Anki device used in the last 90 days (below) |
| `rating_count` `int`, `rating_avg` `numeric` | visible reviews |
| `rating_bayes` `numeric` | Bayesian average (below) |
| `created_at`, `updated_at` | first approval; latest version received on any edition |
| `score` `double` | « Relevant » score (below) |
| `search` `tsvector` | weighted: name (A), tags (B), description (C), handle (D) |
| `search_text` `text` | folded name + description, for trigram similarity |

The display edition is the deck's first edition by code **(my call)**; the catalogue card already
picks the edition in the visitor's language at render time from the deck's editions, so the
per-locale name keeps working: the entry stores, per edition, `{code, name, description,
languages}` in a small `editions jsonb` column used only for display, never for filtering.

**Indexes**: GIN on `tags`, GIN on `languages`, GIN on `search`, GIN `gin_trgm_ops` on
`search_text`, btree on `license`, and one btree per sort, each ending with `deck` as tie-break:
`(score DESC, deck)`, `(followers DESC, deck)`, `(rating_bayes DESC, deck)`, `(created_at DESC,
deck)`, `(updated_at DESC, deck)`, `(name COLLATE "und-x-icu", deck)`, `(size, deck)`.

**Tags**:

- `tags` — `slug` (PK, `^[a-z0-9]+(-[a-z0-9]+)*$`, 2–40 chars), `label` (display text as first
  written, e.g. « JLPT N5 » for `jlpt-n5`), `merged_into` (nullable FK tags), `banned_at`
  (nullable), `created_at`.
- `deck_tags` — `(deck, tag)` PK, `source` (`author` | `community`), `added_at`. Holds **shown**
  tags only.
- `tag_proposals` — `(deck, tag, customer)` PK, `created_at`. One row per follower proposing a tag.
- `deck_tag_blocks` — `(deck, tag)` PK: tags the author removed and blocked.
- `tag_counts` — `tag` (PK), `decks int`, `followers int` (sum of `followers` of its decks), for the
  tag list and the « most followed tags » entry points; refreshed by the periodic job.

Tag slugs are derived from what is typed: Unicode NFKD, accents stripped, lower case, any run of
non-alphanumerics becomes `-` **(my call)**. A typed label whose slug exists reuses the existing
tag. A merged tag resolves to its target everywhere (input, proposals, URLs redirect 308 to the
target's page). A banned tag cannot be added or proposed and is removed from every deck.

### Where the tables live

The kit's schema extension point (`SchemaComplement`) covers partial unique indexes and `ON DELETE`
rules only; it cannot express `text[]`, `tsvector`, GIN or trigram indexes, an ICU collation, or
`CREATE EXTENSION pg_trgm`. Split **(my call)**:

- `tags`, `deck_tags`, `tag_proposals`, `deck_tag_blocks` are **Payload collections** of the decks
  module (plain columns and btree indexes), so the admin's tag list, merge and ban can use Payload's
  admin.
- `catalogue_entries` and `tag_counts` are **read models**, rebuilt from the collections at any
  time. Agreed with the kit's orchestrator (2026-12-25), everything stays in Engrami first: a
  **migration of the decks module** writes their SQL (extension, tables, GIN and ICU indexes) and
  keeps a snapshot identical to the previous one, since Payload's schema does not change. The plan's
  first step runs `migrations-cliche.check` on it. If the check passes, nothing goes to the kit. If
  it reports these tables as drift, the check is **not** touched: the kit's orchestrator is told,
  and a small kit series adds a list of tables outside Payload that the check ignores. Their rebuild
  is a task of the module.

### Who can do what

- **Author** (owner of the deck): sets 1–5 tags when creating the deck (required) and edits them
  later, always keeping **1–5 author tags** (decided with the owner: the limit applies to author
  tags only; community tags come on top, up to the total cap of 10); accepts or rejects pending
  proposals; removes any shown tag; removing a tag offers « remove » or « remove and block ».
- **Follower** (signed-in customer who follows at least one edition of the deck, not its author):
  proposes up to 3 tags per deck **(my call)**; sees their own pending proposals; can withdraw one.
- **Auto-show rule**: when a tag reaches **3 distinct proposers** on a deck and is neither blocked
  on that deck nor banned, it becomes a shown `community` tag (proposals for it are then deleted).
- **Cap**: a deck shows at most **10 tags** in total, author and community together **(my call)**;
  a proposal that would exceed the cap waits until the author makes room.
- **Administrator**: merges and bans tags site-wide; can remove a tag from any deck (moderation).
- A deck whose author account was deleted keeps its tags; with no author to accept, only the
  auto-show rule applies; administrators can still remove tags.
- Rate limits reuse the module's existing limiter: tag proposals per customer per hour **(my call:
  20/h)**.

### Ranking: the « Relevant » score

Decided with the owner: active followers, Bayesian rating and upkeep, with upkeep counted through
active followers so that a finished deck that people still use stays well ranked.

- **Active follower**: a distinct customer following the deck who has a device token
  (`device_tokens.last_used_at`) used in the last 90 days. No new data is collected: the hub already
  records each Anki device's last use.
- **Bayesian rating**: `rating_bayes = (C·m + Σstars) / (C + n)`, with `m` the site-wide mean of
  visible ratings and `C = 10` **(my call)**.
- **Score** **(my call on exact weights, to be tuned on real data)**:
  `score = 1.0·ln(1 + active_followers) + 0.5·ln(1 + followers) + 0.8·(rating_bayes − m)·min(1,
  n/10) + 0.3·freshness`, where `freshness = exp(−age_days_since_update / 365)`.
  Active followers dominate; freshness is a small bonus, so a finished deck with active followers
  keeps its place, and an abandoned deck with no active followers sinks.
- An author following their own deck does not count **(my call)**; follows by a single customer
  count once whatever the number of editions.
- The weights live in one domain function with tests, so retuning them is one change and a
  recompute.

### Keeping it up to date

- **At publish** (new version) and **at approval / hiding / unhiding**: upsert or delete
  the deck's `catalogue_entries` row synchronously in the same request **(my call)**, so a published
  deck appears with its new name and note count at once.
- **At tag changes** (author edits, acceptance, auto-show, merge, ban): update `deck_tags`, the
  entry's `tags` and `search`, synchronously.
- **At follow / unfollow and review / review moderation**: update `followers`, `rating_*` for that
  deck only, synchronously and cheaply (counts by indexed lookups on that deck), or mark the deck
  dirty for the job **(left to the builder: either is acceptable if bounded per deck)**.
- **Periodic job** (hourly **(my call)**): recompute `active_followers`, `score`, `m` (site-wide
  mean) and `tag_counts` in bounded batches; never a single statement over all rows inside a
  request. Payload jobs are already used by the module (`decks-follows-snapshot`), so the job is a
  Payload task of the decks module.
- Decks are never deleted today (`delete: never`); the adapter exposes a row removal anyway, for a
  future deletion path. Deck deletion is not part of this work.
- A full rebuild (a task of the decks module) recreates every entry from the source tables, used by
  the migration and as a repair tool.

### Queries

- **Keyset pagination**: the URL carries an opaque cursor (the last row's sort key and `deck`),
  `?after=…`; « previous » uses the reverse order. Page size stays 20.
- **Total**: shown approximately above 10 000 (« more than 10,000 decks ») and exactly below, via a
  capped count (`SELECT count(*) FROM (… LIMIT 10001)`) **(my call)**.
- **Search**: `search @@ websearch_to_tsquery('simple', unaccented query)`. When it returns
  nothing, fall back to trigram similarity on `search_text` (≥ 0.3).
- **Speed budget (my call)**: strict for browsing (catalogue, tag pages, filters without text):
  answered from an index in sort order, whatever the catalogue size. Text search and very broad tags
  may **degrade gracefully** but stay bounded: matches are ranked among at most the first **1,000
  candidates** taken in score order (`ts_rank` then score within those), so a common word never
  scores the whole catalogue. A tag holding a large share of decks sorted by score uses the
  `(score DESC, deck)` index filtered by `tags @>`, which stops after a page of hits.
  The `simple` configuration with folding is used for every language **(my call)**: per-language
  stemming would need the deck's language at query time and adds little for short names.
- **Filters**: `tags @> ARRAY[...]` (all selected tags), `languages && ARRAY[...]`, `license = …`,
  size buckets.
- **Languages list** for the filter: from a small cached table or `tag_counts`-like aggregate
  refreshed by the job, never computed per request.
- **Port**: `CatalogueIndex` in the application layer (search, tag page, tag list, upsert, delete,
  rebuild), implemented by a PostgreSQL adapter. A future search engine would be a second adapter
  rebuilt from PostgreSQL.

### Pages

- **Catalogue** `/[locale]/decks`: search field, the most followed tags as chips, filters (tags,
  language, licence, size), sort select (Relevant default), results grid with the existing card
  plus its tags, keyset « previous / next ».
- **Tag page** `/[locale]/decks/tag/[slug]` **(my call on the path)**: the tag's label, deck
  count, the same list filtered on the tag with the same sorts and filters; merged slugs redirect.
- **Deck page**: shows the deck's tags (links to tag pages); for a follower, « Suggest a tag »;
  for the author, pending proposals with accept / reject, and tag editing.
- **Deck creation** (author space, `NewDeckDialog`): a tag input with autocomplete, 1–5 required.
- **Admin**: tags list with merge and ban.
- **Sitemap**: tag pages and deck pages (deck pages are not listed today), served by a **route of
  the decks module** as its own sitemap index with files of 50,000 addresses, next to the kit's
  sitemap (agreed with the kit's orchestrator, 2026-12-25). The kit's `robots.txt` names only its
  own sitemap; a small kit series will add a configured extra sitemap line. Until then, the decks
  sitemap is declared in the search engines' consoles **(my call)**.
- No client JavaScript is required for browsing (plain GET forms, as today); the tag input
  autocomplete is progressive enhancement over a plain text field.

### Migration of existing data

- The five published decks get tags: Claude proposes them in the migration, the owner reviews them
  in the plan's pull request.
- Existing pending decks (no tags yet) must get 1–5 tags before approval **(my call)**: the admin
  approval refuses a deck without tags, and its author is asked to add them.
- The migration creates the tables and indexes (`CREATE EXTENSION IF NOT EXISTS pg_trgm`), then
  runs the full rebuild.

## Open points left to the builder

- Exact column names, cursor encoding, size buckets.
- Synchronous per-deck count updates versus a dirty flag picked up by the job, as long as no
  request does work proportional to the whole catalogue.
- The exact UI layout of filters and of the tag proposal flow, within the existing design system.

## Testing

- Domain: tag slug folding, auto-show rule, cap, Bayesian rating and score (pure functions).
- Integration (PostgreSQL): every write path keeps `catalogue_entries` consistent with the source
  tables (publish, approve, hide, follow, review, tag changes, merge, ban); the full rebuild gives
  the same rows as incremental updates.
- Query plans: a test seeds a large catalogue (e.g. 200 000 entries, generated in SQL) and checks
  with `EXPLAIN` that each catalogue query uses its index and that a page answers under a budget
  **(my call: 50 ms on the CI runner)**.
- HTTP and browser: catalogue, tag page, filters, keyset pagination, tag proposals, author
  acceptance, admin merge and ban; no-JS browsing still works.
