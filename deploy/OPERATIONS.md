# Operations

One monitoring workflow, with no new service on the VPS:

- `Monitor production`: every hour, HTTP check of the database and of the FR/EN pages.

## Backups

This repository has no backup workflow of its own. Two mechanisms cover the site:

- **Off-site, every night**: the infra-traefik repository backs up this site's database and
  media (encrypted restic to Backblaze B2, 30 days then one snapshot
  per month over 6 months), with an automatic restore test every week.
  The site is declared there in `sites.json`. Content, retention and restore
  procedure: `docs/restauration.md` in the infra-traefik repository.
- **Before each deployment**: `deploy/release.py` exports the database and the media
  to `/srv/<slug>/backups/<date>-<sha>/` before the migrations. These
  local backups and the releases (`releases/`) are pruned after each
  successful deployment: the 5 most recent of each are kept, enough to roll
  back quickly. No volume cleanup is added.

Secrets and configuration are not in the backups: they are
rebuilt from this repository and its GitHub secrets.

A production recovery requires explicit approval and follows the
infra-traefik procedure; no improvised command on the VPS. Do not go back to an
old image without checking schema compatibility.

## Visitor accounts (`accounts` module)

- **Access logs**: the Traefik logs (and those of the web container) contain the full URL
  of requests, and therefore the token of the links sent by email: login link
  (`/api/auth/magic-link/verify?token=…`, single use, 15 minutes) and account deletion link
  (`/api/auth/delete-user/callback?token=…`, 24 hours). Never share an excerpt of
  these logs that contains a still valid token; the application itself never writes a link
  to its own logs.
- **Rate limit**: Traefik's `-auth` router (`docker-compose.prod.yml`) sends link
  requests, their opening and account deletion through the same per-IP-address counter
  (5 per minute) as administrator login and their TOTP codes; never `get-session` or
  `sign-out`. Visitors behind the same address (office, NAT) therefore also use up the login
  budget of an administrator at that address: 429s on `/api/users/login` can come from there.
- **Tokens in the database** (`auth.verification`): the token of a login link is stored there only
  hashed (SHA-256), so reading the database gives no usable login link. The
  token of an account deletion link stays there in clear text for its 24 hours (Better Auth's
  default setting, kept because the cleanup of pending links of a deleted account
  finds them by their `delete-account-` prefix): it is not enough, deletion also requires
  the visitor's session in their browser. Treat a database export as confidential.
- **Hourly job `accounts-orphan-sweep`** (`accounts` queue, at the 17th minute of every hour,
  web container): deletes the `customers` documents (« Clients » in the administration) whose
  Better Auth user no longer exists and that are more than 10 minutes old, which is what an
  interrupted account deletion leaves behind. It also purges, in the `auth` schema, expired links
  (a login link never opened keeps the address it was sent to; Better Auth only
  erases them during another verification) and rate-limit counters older
  than one hour. It touches nothing else.
- **« Suppression de compte incomplète »** (`error` level): an account deletion, or the
  job above, did not complete. The line carries the step (`step`) and the Better Auth identifier
  (`authUserId`), never the email address. A new attempt by the visitor, then the hourly
  job, normally finish the work; if the line comes back, an administrator deletes the
  matching customer in the administration (« Clients », which also deletes the
  Better Auth user), then looks for the cause (database, logs around the error).

## Decks (`decks` module)

The **`hub-files`** volume (compose: `engrami-hub-prod_hub-files`, mounted on `/data/hub`,
`HUB_DATA_DIR`) holds the uploaded decks:

- `blobs/<first 2 characters of the sha256>/<sha256>`: the files, addressed by their content
  (bytes, 0444, never rewritten); the database (`versions.files`) says which files make up a
  version;
- `tmp/`: the workspace of uploads in progress (`publish-<uuid>`, `blob-<uuid>`), always
  deleted at the end of an upload, successful or not. Leftovers exist only after an abrupt stop of the
  process: deleting them by hand is safe when no upload is in progress.

A refused or interrupted upload can take up to 100 MB (compressed) plus 500 MiB (uncompressed) of
disk while it is processed. The blobs of an upload whose recording failed remain (orphans,
accepted for this stage); delete nothing under `blobs/` without comparing with the database.

> **Backup.** `hub-files` is managed by compose, outside the deployment kit's list of
> volumes: the pre-deployment backup (`deploy/release.py`) **does not contain it**. The
> nightly backup of `infra-traefik` contains it: the `sites.json` registry declares this volume there
> (`fileVolumes` of the `engrami-hub` site). Every night, the `engrami-hub` restic snapshot receives
> `files-hub-files.tar` and `files-hub-files.sha256` next to the database and the media. The Monday
> restore test checks the archive and that every blob listed by `versions.files` in the restored
> database is in it. Restore: `docs/restauration.md` in `infra-traefik` (like `media.tar`,
> owner 1001:1001). The volume exists only after the site's first `docker compose up`: the
> nightly backup fails as long as the site is not deployed. These guarantees hold only once
> this version of `infra-traefik` (PR NayanChauveau/infra-traefik#4) is merged and deployed.

### Moderation

- **Approve**: administration dashboard (`/admin`), panel of pending decks,
  **Valider** button. **Hide**: same panel, or the deck's record (« Decks » collection), with a
  **required reason**. Two-factor authentication required.
- A hidden deck: `/d/…` addresses in 410, publishing refused with 410, absent from the catalogue, page
  « Deck retiré ». To restore it, approve it again.
- A deck whose account was deleted stays published under the marked username; its removal on
  request is done with **Masquer**, with a reason. Its token is revoked at deletion and
  nobody can publish it again.
- For an active account, the author regenerates or revokes their token from `/compte/decks`. The hub
  keeps only its hash and cannot read it back.

### Limits and error responses

The values (archive of 100 MB, 500 MiB and 20,000 files, `deck.json` of 16 MiB, checker at
768 MiB of address space, upload received within 120 s, 2 simultaneous publications, 30 per deck per 10
minutes, Traefik `-publish` router at 30 per minute) are constants in the code:
`src/modules/decks/composition.ts` (archive size, per-deck rate, simultaneous publications),
`src/modules/decks/adapters/files/extract.ts` (500 MiB, 20,000 files),
`src/modules/decks/adapters/files/workspace.ts` (`deck.json`, 120 s),
`src/modules/decks/adapters/python/checker.ts` (checker memory), and in the Traefik labels of
`deploy/compose.hub.yml` (`-publish` router).

Quotas per author (`src/modules/decks/domain/quotas.ts`): 10 decks; at most 3 versions for a
pending deck, until it is approved; 2 GiB stored, counted as the sum of the sizes of the
files of each version (403 with a `quota` entry). For a legitimate author who reaches a
quota, there is no setting: changing the constant requires a deployment. `HUB_MAX_UPLOAD_BYTES` sets the archive size without changing the
code. **429**s on `/api/publish/` come from the per-deck counter (application) or per-IP counter
(Traefik); **503**s from the queue of 2 publications; **408**s from an upload that lasted more than
120 s; **403**s from the quotas. An author can rerun their CI: uploads
are idempotent.

### Logs and monitoring

- An upload interrupted by the client is logged as a warning (`publish_upload_aborted`, with
  the edition and the cause, never a path or the token). A disk error (`ENOSPC`, permissions) is
  logged as an error with a 500 response: check the volume's space.
- The disk space of `hub-files` is not monitored (the hourly check is HTTP).
- A checker running out of memory gives the author a 422 « deck.json is too complex », with no
  error log; a killed checker (for example by the kernel) gives a 500 logged as
  `publish_failed`.

> **TO SORT OUT BEFORE OPENING SIGN-UPS.** Set up an alert on the VPS's disk space
> (`hub-files` volume included): the quotas bound each author (2 GiB), not the number of authors.
> This is an infrastructure step for the owner, outside this repository (no manual change
> to the VPS from here).
- Publishing and the `/d/…` service stay open during site maintenance.

### Differences from the starter's image

`production` image: Python 3.13 copied from a pinned `python` image, standard library
extensions without a shared library removed, `engrami` library copied into `vendor/engrami`
(to update with `node scripts/vendor-engrami.mjs`, then commit), writable volume
`hub-files`, `web` container still read-only. Details: the comments at the top of
`Dockerfile.site`.

### Serving and preview

`/d/<username>/<deck-id>/…` is streamed from the blobs, with `ETag` (sha256) and 304,
`Cache-Control: public, max-age=300` for `index.json` and `deck.json`, `public, max-age=31536000,
immutable` for media. Every response carries the CSP `default-src 'none'; frame-ancestors 'none';
sandbox` and `nosniff`. Media are never served as `text/html`. The card preview
(`/preview/…`) is one document per side, in an `<iframe sandbox="allow-scripts">` with an opaque
origin, with its own CSP without `script-src`: card scripts do not run there. `robots.txt`
excludes `/d/` and `/preview/`.

## Notifications and limits

Enable GitHub Actions notifications for failures in the account
preferences. No Sentry and no extra SSH monitoring in this MVP.
See [Actions notifications](https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs).

GitHub schedules can be delayed. An HTTP check does not detect
a lack of disk space; this check is postponed.
