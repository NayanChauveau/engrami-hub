# Production — through GitHub Actions only

No manual command on the VPS to install, test or update the site. The scripts in this folder are versioned and run by the `Deploy production` workflow. Tests use only local Docker or GitHub runners.

Deployment stays inactive as long as the `PRODUCTION_DEPLOY_ENABLED` variable is not `true`. Hourly HTTP check and backups: see [simplified operations](OPERATIONS.md).

## Files

| File | Role |
|---|---|
| `Dockerfile` | Multi-stage build with no database and no real secret; two non-root targets (UID 1001): `production` (web image: standalone Next.js server, static and public files, without pnpm/npm, tsx, TypeScript sources or build tools) and `ops` (one-off jobs: Payload CLI, tsx, migrations and scripts) |
| `docker-compose.prod.yml` | Web/PostgreSQL services (`WEB_IMAGE`), one-off jobs `migrate`, `bootstrap-admin` and `email-test` (`OPS_IMAGE`), persistent media, Traefik HTTPS routing |
| `.github/workflows/ci.yml` | Lint, TypeScript, generation, isolated database tests, Docker build and persistence test; publishes the tested images when `deploy.yml` asks for it. Browser and Lighthouse tests only if what a visitor sees can change, module removal trials only if a module, a page, a test or a script changes (`scripts/ci-changes.mjs`, compared with the last fully green run) |
| `.github/workflows/deploy.yml` | CI → GHCR images tagged by SHA (`:<sha>` web, `:<sha>-ops` one-off jobs) → exact deployment over SSH; a push that changes only documentation (`*.md`, `docs/`) starts nothing |
| `deploy/preflight.py` | Checks the parameters before any write to the VPS |
| `deploy/dispatch.py` | Sends the release's exact Compose file and script from the runner; no Git on the VPS |
| `deploy/release.py` | Server preflight, volumes, backups, migration, first account, activation, HTTPS and protected-site checks |
| `.github/workflows/admin-reset.yml` and `deploy/admin_reset.py` | Manual reset, through CI, of an existing administrator's password |
| `.github/workflows/cutover-check.yml` and `deploy/cutover_check.py` | Read-only check of a domain: DNS, SPF/DKIM/DMARC, certificates, redirects, pages, headers, reachable webhook, protected site |
| `.github/workflows/email-test.yml` and `deploy/email_test.py` | Sends a test email from a one-off `email-test` container (ops image of the current release, traefik network for SMTP egress), with the deployed configuration, even in simulated mode |
| `.github/workflows/purge-test-data.yml` and `deploy/purge_test_data.py` | Manual purge of test data (type `PURGER`): database backup, then deletion of orders, customer photos (files included), Stripe events, order emails and anti-abuse counters. Content, prices, settings, legal pages, holidays and accounts are kept. Refused while « Site en maintenance » is unchecked |
| `deploy/smoke.py` | Local/CI test with temporary `<slug>-ci-*` project, networks and volumes; site-specific checks in `deploy/smoke_site.py` (`smoke.extension`) |

## Kit options in `site.config.json` (`deploy`)

The `deploy/*.py` scripts are shared by several sites; what differs from one site to another lives in `site.config.json`. `tests/test_release_plan.py` compares this site's plan (release commands in order, Compose environment and labels, input sent) with `tests/fixtures/release-plan.json`.

| Key | Role (value here) |
|---|---|
| `volumes.media` | Media volume, or `null`: no `media-init`, no media archive, no `SITE_VOLUME_MEDIA` |
| `opsJobs` | One-off services run in this order before the containers are swapped (`migrate`, `bootstrap-admin`); `bootstrap-admin` receives the `BOOTSTRAP_ADMIN_*` secrets |
| `requiredSecrets` | Required secrets, not rotatable by a deployment; always `POSTGRES_PASSWORD` (at least 24 characters), the others at least 32. Default: `POSTGRES_PASSWORD` only |
| `optionalSecrets` | Secrets passed on if they exist (e.g. `SENTRY_DSN`). Default: none |
| `payments`, `email` | Stripe and email checks and variables (`true` here). Default: `false` |
| `quietWindow` | Swap between seconds 3 and 15 of the minute, away from scheduled jobs (`true` here) |
| `wwwRedirect` | `<name>-www` router: `www.<host>` redirected with a 301 to `<host>` (`false` here) |
| `timings` | Optional: `settleSeconds` (5), `drainSeconds` (4), `healthTimeoutSeconds` (150, wait for a healthy web container) |

Any deployment input containing a line break is refused by `preflight.py`, named without its value; an invalid input received by `release.py` is reported by its position only. The archive sent contains only regular files from the allowed list; the remote run ignores SIGPIPE and SIGHUP and is cut off after 900 s.

## GitHub settings to configure before activation

Configure these values in GitHub, never in the repository, a plain-text command or a versioned file. The SSH password used for the audit was not saved in the project and no GitHub secret was created automatically.

**Repository** variables:

| Variable | Value |
|---|---|
| `PRODUCTION_DEPLOY_ENABLED` | Absent/`false` as long as deployment is not approved; `true` to enable |
| `PRODUCTION_HOST` | `deploy.defaultHost` by default; change this variable to use another domain |
| `PRODUCTION_ALIASES` | Optional. Extra names separated by commas (e.g. `www.<domain>`), redirected with a 301 to `PRODUCTION_HOST`; 5 at most |
| `PUBLIC_INDEXING` | `false` by default. `true` opens indexing of public pages (see below) |

Create the GitHub environment `production`. The secrets below can be configured there; `GITHUB_TOKEN` is provided automatically by Actions.

| Secret | Description |
|---|---|
| `SSH_HOST` | VPS host or IP |
| `SSH_USER` | Account with access to Docker and to `/srv/<slug>` |
| `SSH_PORT` | SSH port; 22 if absent |
| `SSH_KNOWN_HOSTS` | Already verified SSH host key entry, in known_hosts format; no disabling of StrictHostKeyChecking and no automatic trust through ssh-keyscan |
| `SSH_KEY` | Private key already authorized on the VPS, if using key authentication |
| `SSH_PASSPHRASE` | Key passphrase, if needed |
| `SSH_PASSWORD` | Alternative to the key: password of the SSH account; it is entered through SSH_ASKPASS, never through a command argument |
| `POSTGRES_PASSWORD` | Dedicated, random PostgreSQL secret, at least 24 characters; keep it between deployments |
| `PAYLOAD_SECRET` | Dedicated, random secret, at least 32 characters; keep it between deployments |
| `BETTER_AUTH_SECRET` | Dedicated secret for visitor accounts, random, at least 32 characters; keep it between deployments. Only if the site keeps the `accounts` module (`pnpm module:remove accounts` removes it from the configuration and the deployment) |
| `BOOTSTRAP_ADMIN_EMAIL` | Email chosen by the user for the first production administrator |
| `BOOTSTRAP_ADMIN_NAME` | Name chosen for this account |
| `BOOTSTRAP_ADMIN_PASSWORD` | Password chosen for this account, 12 characters minimum |

The bootstrap uses only the values explicitly provided in the GitHub secrets. It runs before the web starts. If an administrator exists, it creates nothing and changes no password. On an empty database without these settings, the deployment stops before the site is exposed. Both creation modes remain available locally; in production, adding the next accounts from the admin avoids any manual SSH intervention. Any later maintenance command will also have to go through a versioned workflow.

## Manual DNS and domain change

At the domain provider, create an `A` record pointing to the VPS's IPv4 address for
the site's host (`deploy.defaultHost` in `site.config.json`, or the `PRODUCTION_HOST` variable),
TTL 300 if available. Do not touch the other records. DNS alone does not publish
the application: it then needs its CI deployment and the Traefik certificate.

To move to the final domain: create its A record pointing to the VPS, update the repository variable `PRODUCTION_HOST` with the full name (without `https://` or path), then rerun the CI deployment. Traefik routing, the public URL and the HTTPS checks use this variable; volumes and secrets stay the same. The domains in `deploy.protectedHosts` (the sites already in production on the VPS) are refused. The health of the protected site (`deploy.protectedHealthUrl`) is checked before and after each deployment.

Each alias in `PRODUCTION_ALIASES` gets its own certificate and a permanent redirect to `PRODUCTION_HOST`, path and parameters kept. Create its DNS record pointing to the VPS first: without DNS, Let's Encrypt cannot issue the certificate.

Indexing: as long as `PUBLIC_INDEXING` is `false`, Traefik adds `X-Robots-Tag: noindex, nofollow` to every response, the pages declare `noindex`, `robots.txt` disallows everything and `sitemap.xml` is empty. With `true`, the Traefik header is removed, the public pages (home, order, legal pages) become indexable and the FR/EN sitemap is published. Administration, the API, access and order tracking stay `noindex` in every case (headers in [next.config.mjs](../next.config.mjs)).


## What a deployment does

1. Run the two CI jobs: quality/integration and Docker image test. The build uses an unreachable database URL and dummy values, with no production secret.
2. Publish the images tested by the Docker job, built only once on the runner: `ghcr.io/<owner>/<slug>:<sha>` (web) and `ghcr.io/<owner>/<slug>:<sha>-ops` (migrations, first administrator, CI scripts). The VPS does not compile the application.
3. If production activation is absent, stop here: no connection to the VPS and no DNS change.
4. Check the GitHub settings. The DNS must already have been created manually by the user. The CI queries no DNS API and changes no record.
5. Send the release's Compose file and script to `/srv/<slug>/releases/<sha>` over SSH with a pinned host key. Secrets travel in a temporary file with restrictive permissions, deleted immediately after reading and when SSH exits. No Git clone/pull is done on the VPS.
6. Check Docker, the existing Traefik network, at least 2 GB of available RAM and 5 GB of free disk, then the health of the protected site. Do not recreate or reconfigure the shared proxy.
7. Check ownership of the dedicated volumes. If the configuration already exists and a volume is missing, stop: do not silently replace lost data with an empty database. After a successful release, also check that the PostgreSQL cluster is present before starting it.
8. Pull both images (web and ops), create the volumes only at the first CI bootstrap, keep the secrets, start PostgreSQL and set the rights of the media directory to UID/GID 1001.
9. Back up PostgreSQL then the media, without stopping the site (the database first: every file it references is already in the media archive), then apply the migrations through a one-off container. A failed migration blocks activation; the old web keeps serving.
10. Check/create the first administrator from the secrets, then switch the web without downtime: a new container starts next to the old one, Traefik uses it only once its healthcheck is green, the old one is removed from Traefik (`/tmp/draining`, `/api/ready` answers 503) then stopped cleanly. The switch happens between the 3rd and the 15th second of a minute, away from the run of the commerce jobs (every minute), so that none runs twice. If the new one is never healthy, it is removed and the old one stays online. Check `https://<host>/api/health` and the protected site again.
11. Record the metadata of the successful release. After full success (HTTPS health checked, `current.json` written), keep locally only the 5 most recent backups and the 5 most recent releases (`KEEP_LOCAL_BACKUPS`, `KEEP_RELEASES` in `release.py`): only real `backups/<timestamp>-<sha12>` and `releases/<sha40>` folders are pruned (symbolic links and other names ignored), never the current release or the referenced backup; the data volumes are never touched. Never any pruning on failure.
    At the same time, image retention (`prune_images`, `release.py`) for the `ghcr.io/<owner>/<slug>` repository only: a release = the pair `<sha>` (web) + `<sha>-ops` (one-off jobs, never running continuously). We keep both tags of the current release (the current `-ops` tag is kept even if no container uses it), those of any release whose image is used by a container (running or stopped) and those of the 2 other most recent releases (creation date). The other tags are removed with `docker rmi <repository>:<tag>` (never `-f`), then `docker image prune -f` (orphan layers only). Other repositories and tags that are not `<sha>`/`<sha>-ops` are never touched; a failure is logged (tag only) and never makes a healthy release fail.

Updates happen without downtime. Two limits: a change of the Traefik labels makes the old and new containers diverge for a few seconds (404 during the switch); and the old code runs for a few seconds on the migrated schema, so a column is only dropped or renamed one release after the code stopped using it. The other sites are not stopped.

## Rolling back a release

No manual command on the VPS. To go back to the previous behaviour:

1. If needed, suspend new orders in the admin (**Commandes et livraison → Accepter les commandes**).
2. Locally: `git revert <faulty-sha>` (one commit per release to undo), get the commit approved, then the push.
3. The push reruns the full pipeline: CI, new image identified by its SHA, local backup before migration, migrations, startup, and HTTPS and protected-site checks.
4. Check `/api/health`, `/fr`, `/en`, ordering and the admin, then the next `Monitor production` run.

This path works as long as **migrations stay additive** (new tables, optional columns, new enum values): the old code ignores what it does not know. Down migrations are never run in production. A destructive migration (dropping or renaming a column, stricter constraint) first requires a dedicated CI recovery procedure; failing that, do not ship it.

Check after deployment, once the administrators are enrolled (read-only, from a workflow or an audit):

```sql
SELECT count(*) FROM users WHERE totp_secret IS NULL;
```

The result must be `0`. A non-zero value means that an account is not enrolled yet: anyone who knows its password can enrol their own device in its place. The web logs contain one « Double authentification configurée. » line (identifier and IP) per enrolment.

## Resetting an administrator password

Manual workflow **Actions → Reset admin password**, restricted to `main` and to the `production` environment:

1. Create the environment secret `ADMIN_RESET_PASSWORD` (12 characters minimum), keeping this password in the password manager.
2. Run the workflow with the email of an **existing** administrator account (no account is created).
3. The password is passed to the container through standard input only; the account is unlocked, its sessions revoked and its two-factor authentication key erased (new enrolment at the next login).
4. Then delete the `ADMIN_RESET_PASSWORD` secret from GitHub.

Locally, the interactive command `pnpm admin:reset-password` remains available.

## Persistence and isolation

Fixed Compose project: `<slug>-prod` (`deploy.composeProject`).

Fixed external volumes created **by the CI script**:

- `<slug>-prod-pgdata` for PostgreSQL 18 (mount `/var/lib/postgresql`);
- `<slug>-prod-media` for public images.

They carry a checked ownership label and are independent of containers and releases. The pipeline never runs `down -v`, `volume rm`, `system prune` or any deletion of data in production (only the pruning of old backups, local releases and application images above applies). Replacing/recreating a container does not delete its data.

PostgreSQL has no published port and is connected only to the project's internal private network. Only the web joins the existing Traefik network. The migration and bootstrap tools are not exposed to Traefik. The router, service and middleware names are specific to the site (`deploy.traefikName`).

Traefik provides HTTPS with its existing `le` resolver. `APP_URL` is set on the server side, authentication cookies are Secure/SameSite Lax in production, and no cookie domain shared with another site is set. The provisional MVP stays `noindex`, in the metadata and through the proxy's X-Robots-Tag header.

## Persistent secrets and backups

`/srv/<slug>/runtime.json` keeps the configuration of the last release, including the stable secrets, with 0600 permissions. The values are not built into the image or into process arguments. A change of `POSTGRES_PASSWORD` or `PAYLOAD_SECRET` in GitHub causes the deployment to be refused; it does not implicitly change the database or the sessions. A rotation needs a specific CI procedure.

The pre-migration backups (only the 5 most recent) are kept in `/srv/<slug>/backups/<date>-<sha>/`: PostgreSQL dump in custom format, media archive and configuration of the previous release. Permissions are restrictive. The registry uses a transient Docker configuration, without changing the VPS's normal Docker login.

**These volumes and local backups protect redeployments, not the physical loss of the VPS.** The nightly off-site copy (restic + Backblaze, with a weekly restore test) is made by the infra-traefik repository, which describes its restore in `docs/restauration.md`; this repository no longer has a backup workflow of its own (see [OPERATIONS.md](OPERATIONS.md)); locally, only the last 5 backups and the last 5 releases remain, enough to roll back quickly. No restore or down migration is started automatically.

On failure, the old web normally keeps serving. Fix it in the repository, then rerun the CI. Do not intervene manually on the VPS. An image rollback is only safe if its code stays compatible with the already migrated schema.

## Allowed tests

```sh
pnpm type-check
pnpm lint
python3 -m unittest discover -s tests -p 'test_*.py'
docker run --rm -v "$PWD:/repo:ro" -w /repo rhysd/actionlint:1.7.7 -color
docker build --target production -t app:ci .
docker build --target ops -t app:ci-ops .
SMOKE_IMAGE=app:ci SMOKE_OPS_IMAGE=app:ci-ops python3 deploy/smoke.py
```

These commands run only locally or on a CI runner. The smoke test derives the production configuration, but replaces every network/volume name with a random identifier, disables Traefik exposure and publishes only a random loopback web port. It checks the migrations, the idempotent bootstrap, UID 1001, Secure cookies, upload, backups and persistence after the containers are recreated. Its cleanup deletes only the temporary `<slug>-ci-*` resources it has just created.

The kit (`deploy/{dispatch,preflight,release,site_config,smoke,ssh_connection}.py`) is identical byte for byte in every site; `deploy/KIT.sha256` lists their hashes (`tests/test_kit_parity.py`). What the smoke test checks comes from `site.config.json`: ops jobs (`deploy.opsJobs`, run twice), media volume if it exists, pages in `smoke.pages` (each must contain its text), then the `smoke.extension` module (here Payload: purge, test email, two-factor authentication, upload, administrator reset). After a change to the kit: `(cd deploy && shasum -a 256 dispatch.py preflight.py release.py site_config.py smoke.py ssh_connection.py > KIT.sha256)`, then copy the files and the list into the other sites.

The writing script `dispatch.py` refuses to work outside GitHub Actions on `main`. `release.py` is called only by this workflow, from its fixed release path. Do not run them manually.

## First deployment

First deployment of a new site:

- Configure the GitHub secrets and variables, then explicitly approve enabling the deployment.
- Run the remote CI after the commit/push is approved.
- Create the DNS manually at the provider and wait for it to propagate.
- Confirm the HTTPS certificate and admin access on the real VPS, through the workflow only.
- Confirm the health of the protected site before/after this first deployment.

The first attempt may stop if the DNS has not propagated yet within the HTTPS check window (5 minutes). Rerun the CI once it has propagated; existing resources and secrets are kept.


## Commerce — separate Stripe test and live keys

In GitHub → Settings → Environments → production:

| Type | Name | Content |
| --- | --- | --- |
| Secret | `STRIPE_TEST_SECRET_KEY` | API key of the sandbox/test account (`sk_test_…` or `rk_test_…`) |
| Secret | `STRIPE_TEST_WEBHOOK_SECRET` | signature of this sandbox's endpoint (`whsec_…`) |
| Secret | `STRIPE_LIVE_SECRET_KEY` | real API key (`sk_live_…` or `rk_live_…`) |
| Secret | `STRIPE_LIVE_WEBHOOK_SECRET` | signature of the real endpoint (`whsec_…`) |
| Variable | `STRIPE_MODE` | `test` (default) or `live` (real payments) |

The old names `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are no longer read.
Create a separate endpoint in each Stripe environment, possibly with
the same URL `https://<host>/api/commerce/webhook`. Each endpoint has its
own secret; `stripe listen` has yet another secret, for local use only.
Use snapshot events and the list given in COMMERCE.md.

Only the pair of the active mode is used, with no automatic fallback to the other.
With no test key at all, the base can still be deployed with payment disabled.
A partial or incompatible configuration of the active mode blocks the deployment
before any write to the VPS. Live mode requires both secrets. The keys of the other
mode can stay absent. A validly signed webhook whose `livemode` does not match
the active mode is refused before processing. The browser receives the payment
mode, never the keys. Hosted Stripe Checkout does not need a public key.

To change mode: change `STRIPE_MODE`, then rerun the `deploy` job; the
secrets stay in place. Leave `test` for the current trials. This change neither
separates nor cleans the database: test orders stay in the administration
and the production queue; pending payments from the old mode need
that mode to be reconciled. Before the real opening, handle these orders with
the existing application tools, without manually deleting volumes.

Emails stay simulated by default (`EMAIL_MODE=simulated`). For real sending:
variable `EMAIL_MODE=smtp`, secret `SMTP_URL` (`smtps://utilisateur:motdepasse@serveur:465`),
variable `EMAIL_FROM` (`adresse@domaine` or `Nom <adresse@domaine>`) and, optionally,
variable `EMAIL_REPLY_TO` (address only, the one that reads customers' replies). The same
settings serve order emails and administration emails (forgotten
password). In simulated mode, no administration email is sent or written to the logs.

`SMTP_URL` and `EMAIL_FROM` can be deployed before `EMAIL_MODE=smtp`: the
**Send test email** workflow then proves sending from the VPS without enabling order emails.
The preflight refuses `EMAIL_MODE=smtp` without these two values, and any malformed value.
Notifications already handled in simulated mode are never resent after activation.

Address search in the delivery form is optional: secret `GOOGLE_MAPS_API_KEY`
(declared in `optionalSecrets`, passed to the services of the `x-app` anchor in
`docker-compose.prod.yml` — web and one-off jobs migrate, bootstrap-admin, email-test —,
only the web uses it; never displayed). The key comes
from a Google Cloud project where the Places API (New) is enabled, and it is restricted to that single
API. Absent or empty, the form stays usable by hand, without suggestions.
Each web process limits calls to Google to 60 per minute in total, suggestions and
details for all countries combined (`PacedAddressProvider`); beyond that, the search answers
« indisponible » and the customer types their address by hand. Also set quotas in Google
Cloud (requests per minute and per day for Places API (New)) in addition to the budget alert.

Private photos share the backed-up media volume; access to public
files checks that they belong to the public collection. The migrations
create the commerce tables and the Payload jobs; only the web enables the automatic
jobs. No new VPS service and no manual operation. See
[COMMERCE.md](../COMMERCE.md) for webhook events and trials.

### Cache and deployment time

The CI keeps the pnpm store with `actions/setup-node`; the frozen install
prefers these files through `--prefer-offline`, downloading if needed.
The Docker validation and publication jobs already share the GitHub
Actions BuildKit cache (`type=gha`, one scope per target: `scope=web` and `scope=ops`, the
second also reading the first). Publication can therefore reuse the
layers of the build that was just tested.
The store mounted in the Dockerfile also speeds up installs on the same
builder; its persistence between runners is not ensured by the layer cache.
Preparing the production image mounts this same store again and installs the
production subset offline, rather than downloading the
packages again during a `prune`. The lockfile stays frozen.

The Dockerfile copies only `src`, `public` and the configuration files Next.js
needs. The web image contains only the Next.js `standalone` output
(`NEXT_OUTPUT=standalone`, traced files), `.next/static` and `public`; the ops
image contains the production dependencies (without the `@next/swc` compiler), `src`
and `tsconfig.json`, with no Next.js build. A change to documentation or deployment scripts therefore does
not change the compilation layer. Tests still run on every CI,
and the images keep an immutable SHA tag. No database cache, no skipped test
and no new cache infrastructure are added.
