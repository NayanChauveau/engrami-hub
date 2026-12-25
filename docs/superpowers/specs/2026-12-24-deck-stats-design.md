# Deck statistics — design

Status: approved by the owner on 2026-12-24. Decided with the owner on 2026-12-24. Lines marked **(my call)**
were filled in by Claude and are open to correction.

## Intent

Let an author see whether their deck is liked and growing. Let a learner see how many people
follow a deck, next to its rating (deck reviews, `2026-12-24-reviews-design.md`).

## Goals

- **Follows**, exact: shown **publicly** on the deck page and in the catalogue, and to the author
  with their history.
- **Installs**: downloads of an edition's `deck.json` that are a first install, told apart from
  updates by a header the add-on sends.
- **Active installs (estimate)**: the add-on's daily update checks of a deck, counted per day.
- The author sees, on their deck page in the author space, totals and a 12-week chart of follows,
  installs and active installs, plus the reviews' average once reviews exist.
- No personal data: no IP address, no device id, no account; only counts per day.

## Non-goals

- Per-card statistics, review statistics from Anki, where visitors come from, exports.
- Page-view analytics of the website.
- Public install or active-install figures (only follows are public).
- Telling apart people behind the same counts (one person checking twice counts twice).

## Anti-goals

- Storing an IP address, a user agent string, a token or anything that identifies a person.
- A database write on every request to `/d/…`.
- A figure shown as exact when it is an estimate.

## Approaches

- **A. Daily counters held in memory, added to the database every minute (chosen).** The serving
  route adds to in-process counters; a flush adds them to a `deck-stats` table in one grouped
  write per minute. Follows are snapshotted nightly by a scheduled job. Cost: a crash loses at
  most the last minute of counts.
- B. One database write per request. Simpler, nothing lost, but every daily check of every install
  becomes a write on a route that has no rate limit today. Rejected.
- Parsing Traefik's access logs nightly (they hold IP addresses, belong to infra-traefik, and break
  if their format changes) and an external analytics service (one more service; it counts page
  views, not what the add-on does) were rejected.

## Design

### What is counted

Only requests whose `User-Agent` is the add-on's (`Engrami`, `sources.py` `USER_AGENT`), so crawlers
and browsers are not counted **(my call)**. Days are UTC dates **(my call)**.

The add-on's daily check (`ui.py` `_check_one`, every `check_interval_hours`, 24 by default) is a
conditional `GET …/<edition>/deck.json` with `If-None-Match`, answered 304 or 200; it never reads
the hub's `index.json`. Everything is therefore counted on `deck.json`, per edition. The add-on
says what each fetch is with a header `X-Engrami-Fetch`; old add-on versions send none.

| Metric | `deck.json` request (200 or 304) | Add-on fetch |
| --- | --- | --- |
| `install` | `X-Engrami-Fetch: install` | adding a deck (`_fetch_and_add`), installing from the account's follows on another profile (`_fetch_follow`) |
| `update` | `X-Engrami-Fetch: update` | downloading a new version before the update window (`_fetch_for_review`), counted once per update **(my call)** |
| (not counted) | `X-Engrami-Fetch: apply` | the second download when the update is applied (`download_update`), so one update counts once |
| `check` | `X-Engrami-Fetch: check`, or no header **with** `If-None-Match` | the periodic check (`_check_one`) |
| `unknown` | no header, no `If-None-Match` | an install or an update from an add-on version before this change |

Active installs (estimate) = the daily `check` count, summed over the deck's editions for the
deck's figure. Media requests are not counted. Pending decks are counted too (their author tests
them); hidden decks answer 410 and are not counted.

### Storage

- `deck-stats`: `deck`, `edition`, `day` (date), `metric`
  (`install` | `update` | `unknown` | `check` | `follows`), `count` (integer). Unique
  (`deck`, `edition`, `day`, `metric`). Kept indefinitely **(my call)**: one row per edition, day
  and metric is small.
- Counters: a map in each web process, keyed like the table. Every 60 s, and on shutdown when
  possible, one `INSERT … ON CONFLICT DO UPDATE SET count = count + excluded.count` for all keys,
  then the map is cleared. Several processes add up correctly. A failed flush keeps its counts for
  the next one and logs a warning.
- Follows history: a scheduled job (as `accounts-orphan-sweep` in the accounts module) writes,
  once a night **(my call: 03:30 UTC)**, the number of follows of each edition as metric `follows`
  for that day (replacing that day's value). The public figure is read live, not from this table.
- Deleting an account still deletes its follows, as today **(my call)**: a follow is a person's own
  subscription, not collaborative content, so the public count and the next snapshot drop.

### Public follows

- Deck page and catalogue (and recent decks on the homepage): « N suivis » / « N followers », the
  number of distinct accounts following at least one edition of the deck **(my call: distinct
  accounts, not follows per edition)**, next to the rating. Shown from 1 follower; nothing at 0.

### Author space

On the author's deck page (`ui/AuthorDeckView.tsx`), a section « Statistiques » / « Statistics »:

- totals for the last 30 days and since the first count: follows (now), installs, active installs
  (average of daily checks over the last 7 days, labelled « estimation »), and the reviews'
  average and count once reviews exist;
- a chart of the last 12 weeks, one point per week: follows (end of week), installs (sum), active
  installs (average per day). Server-rendered SVG, colours from theme tokens, a text table for
  screen readers **(my call: no chart library)**;
- per edition: installs and follows.
- `unknown` downloads are shown as such (« version inconnue de l'extension ») until old add-on
  versions fade, never added to installs.

### Add-on (`deckdock/addon`)

- Each `deck.json` fetch sends `X-Engrami-Fetch` with the value of the table above
  (`install`, `update`, `apply`, `check`); nothing else changes. New add-on version, its tests,
  its changelog.
- The hub must not depend on it: without the header, a request with `If-None-Match` is a `check`
  and one without is `unknown`.

### Legal texts (`src/site/legal-texts.ts`, FR and EN)

- Privacy: the hub counts, per day, the add-on's downloads and update checks of each deck, and the
  follows of each deck, without keeping anything that identifies a person; the number of followers
  of a deck is public.

### Tests

Unit tests of the counter (keys, metric from request, user-agent filter, flush adds and clears,
failed flush keeps counts); integration on Postgres (upsert adds up across flushes, the nightly
follows snapshot, distinct-account follower count); HTTP test that `/d/…` requests with and
without the header land in the right metric after a flush; e2e of the public count and the author
section (accessibility, 390 px); add-on tests for the header.

## Left to the builder

- How the flush is scheduled in the process (interval timer in the decks module's server code,
  stopped in tests).
- Exact layout of the section and chart within the design system.
- Indexes beyond the unique key.
