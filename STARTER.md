# Create a new site from the starter

The steps, in order, to get a new site running on the VPS (deployed, monitored, backed up) within
a day. It is written for an agent as well as for a human. Steps marked **Owner** are done by the
owner themselves: secrets, keys, DNS, external accounts.

Standing rules ([AGENTS.md](AGENTS.md)): no commit without the owner's explicit approval, and a
separate approval for each push; production only changes through GitHub Actions; DNS is managed by
hand at the provider; no secret in a file, a command or a message.

## Order across repositories

| # | Repository | Step | Who |
|---|---|---|---|
| 1–5 | new site | repository, `init-site` (site with no module), useful modules, site layer, green tests | agent |
| 6 | DNS | A record pointing to the VPS | Owner |
| 7–8 | workstation + VPS + GitHub | `scripts/github-secrets.sh`: key, fingerprint, secrets; variables | Owner |
| 9 | Stripe | Stripe test webhook | Owner |
| 10 | infra-traefik | `sites.json` entry, `generate`, tests, infra deployment | agent + approval |
| 11 | new site | first deployment, **the same day as step 10** | agent + approval |
| 12 | infra-traefik | nightly backup and green checks | agent |

The infrastructure side is described only once, in the infra-traefik README, section
« Ajouter un site »: this guide points to it instead of copying it.

## 1. Create the repository from the template

**Owner** (creating the private repository):

```sh
cd ~/Documents/projets-perso
gh repo create NayanChauveau/<slug> --private --template NayanChauveau/site-starter --clone
cd <slug> && pnpm install --frozen-lockfile
```

The repository is cloned next to the other sites and infra-traefik: `init-site` reads them to
refuse values that are already taken.

## 2. Initialise the configuration

Choose the slug (lowercase and hyphens; it becomes the `/srv/<slug>` folder, the compose project,
the database and the name in the registry), the display name, the domain, a free port and the
default language. A new site starts **with no module at all** (the base only: public and legal
pages, administration with two-factor authentication, CSP, logs, audience measurement,
deployment); modules are added when the site needs them (step 3). If you already know which ones
to keep, `--modules` keeps them right away (along with those they depend on), and
`--reference-prefix` (2 to 6 capital letters) is then required if `orders` is one of them:

```sh
node scripts/init-site.mjs --slug <slug> --name "<Nom affiché>" --domain <domaine> \
  --port <port> --locales fr,en [--modules orders,payments-stripe --reference-prefix <AB>]
```

The script also records in `.starter.json` the starter version the repository comes from (found
from the content of the first commit) and the site's bricks: this is what later lets it be updated
("Update a site from the starter", below). If it cannot find the version (files changed before
initialisation), it stops without writing anything: run it again with
`--starter-version <version du starter>`.

The script refuses, naming it, any slug, port, domain, compose project, volume, folder, Traefik
name or prefix already used by `../infra-traefik/sites.json` (other path: `--registry`) or by
another site repository in the parent folder (`--sites`). It rewrites `site.config.json` and the
development files that depend on it (`package.json`, `docker-compose.yml`, `.env.example`),
removes the modules not kept (with their migrations and their secrets: the site never deployed
them) and writes `.starter.json`, never a secret. **Keep its output**: it is used in steps 7
to 10 (secrets, variables, key, registry entry). Then:

```sh
pnpm dev:setup   # .env, base locale, migrations, contenus, administrateur local (README.md)
pnpm test --group=static
```

The local PostgreSQL port (5434) is the starter's: change it in `docker-compose.yml` and
`.env.example` if both must run at the same time on the workstation.

## 3. Add (or remove) modules

| Module | Depends on | Role |
|---|---|---|
| `orders` | — | generic orders, private tracking, emails |
| `payments-stripe` | `orders` | Stripe Checkout payment, webhook |
| `customer-uploads` | — | photos sent by customers |
| `addresses` | — | address suggestions |
| `accounts` | — | visitor accounts (Better Auth, `auth` schema) |

Add a module when the site needs it (at the latest starter version: run `pnpm starter:update`
first if needed):

```sh
pnpm starter:add payments-stripe   # ajoute aussi orders, dont il dépend
```

The command writes the files of the module and of those it depends on, adds them to
`.starter.json`, then prints what is left to do by hand: the line to add in
`src/modules/index.ts`, the npm packages (`pnpm add …`), the `modules.<module>` section of
`site.config.json`, the module's deployment secrets (for `accounts`: `BETTER_AUTH_SECRET` in
`deploy.requiredSecrets` and `github.secrets`, the `env` of the `deploy` job in
`.github/workflows/deploy.yml` and `docker-compose.prod.yml`, then the GitHub secret, which
`scripts/github-secrets.sh` generates), the migration (`pnpm payload migrate:create`) and the
generated files. The module's hand-written migrations (`migrations` of its brick without a Payload
`.json` snapshot: for `accounts`, `*_accounts_auth_schema`, which creates the Better Auth `auth`
schema) are copied from the starter and registered in `src/migrations/index.ts`; `pnpm payload
migrate:create` then generates the rest from the site's schema (for `accounts`: the `customers`
table and the `accounts-orphan-sweep` task), without copying the starter's generated migrations.

Remove a module:

```sh
pnpm module:remove addresses customer-uploads      # exemple
pnpm module:remove payments-stripe orders          # un module et ceux qui en dépendent
```

The script refuses a module that a kept module depends on (name them together), deletes the
folder, the registry line (`src/modules/index.ts`), the manifest's files (`routes`, `files`), its
section of `site.config.json` and its brick in `.starter.json`. Without `payments-stripe`, it also
sets `deploy.payments` to `false` (deployment no longer asks for the `STRIPE_*` secrets) and
re-records the site's deployment plan (`tests/fixtures/release-plan.json`). Then follow the list
it prints: `pnpm generate:types && pnpm generate:importmap`, the removal migration (`pnpm db:start
&& pnpm db:migrate:create retrait-<modules>`, to be reviewed), then the remaining mentions it lists
(integration tests, deployment smoke test, documentation).

The secrets that only the removed module read (`secrets` of its manifest) go with it: for
`accounts`, `BETTER_AUTH_SECRET` leaves `site.config.json` (`deploy.requiredSecrets`,
`github.secrets`), `.github/workflows/deploy.yml`, `docker-compose.prod.yml`, `.env.example` and
the recorded plans (`tests/fixtures/`); deployment no longer asks for it.

Removing `accounts` from an initialised site: its three migrations (`*_accounts_*`: `auth` schema,
`customers`, `accounts-orphan-sweep` task) stay, and the generated removal migration drops the
`customers` table; add `DROP SCHEMA IF EXISTS "auth" CASCADE` to it (the Better Auth tables, which
Payload does not know about). For any removed module that declares tasks (`tasks` of the manifest:
`accounts-orphan-sweep`, `commerce-maintenance` for `orders`), the removal migration starts, before
the change to the `task_slug` enums, by deleting their rows from `payload_jobs_log` and
`payload_jobs` (the script prints the two `DELETE` statements, derived from the manifests): in
production, the next run of a scheduled task is always waiting in `payload_jobs`, and the enum
conversion would fail, stopping the deployment. This holds whether or not the site has already
deployed the module: deleting its migrations would leave in production, on a site that ran them,
tables (visitor data included) that nothing deletes any more. Also remove the `/api/auth/…` paths
from the `-auth` router in `docker-compose.prod.yml` (the script reminds you). Only `init-site`, on
a repository never initialised and therefore never deployed, deletes the migrations of the modules
not kept (internal option `--delete-migrations` of `scripts/remove-module.mjs`, refused as soon as
a `.starter.json` exists).

## 4. Write the site layer

Everything specific to the site lives in `src/site` (FR/EN texts `messages.ts`, content
`SiteContent.ts`, public data, `SiteChrome.tsx` layout), in `public/` (icon) and in the tokens of
`src/styles/theme.css` ([DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)). The legal pages start from the
sample texts in `src/site/legal-placeholders.ts`, to be replaced in the administration. Adapt
`smoke.pages` in `site.config.json` to the real text of the home page (the production smoke test
checks it). A changed model needs a migration (`pnpm db:migrate:create <nom>`, see
[README.md](README.md)).

## 5. Validate locally, then publish the code

```sh
pnpm test        # groupes static, database, web et browser
```

The owner reviews the whole repository (VS Code), approves the commit, then, separately, the push.
The repository's CI (`CI`, including the `modules` job) must be green. Do not enable deployment
yet: `PRODUCTION_DEPLOY_ENABLED` stays unset or `false`.

## 6. DNS — Owner

At the domain provider: an `A` record from the host to the VPS's IPv4 (TTL 300), and `www` if an
alias is wanted. Do not touch any other record. Details:
[deploy/README.md](deploy/README.md), « Manual DNS and domain change ».

## 7. Deployment key and secrets — Owner

In their own terminal, at the root of the site (the agent does not run it):

```sh
bash scripts/github-secrets.sh --vps <IPv4 du VPS>   # ou la variable VPS_IPV4 du dépôt
```

It reads the slug from `site.config.json` (repository `NayanChauveau/<slug>`, otherwise `--repo`),
creates the key `~/.ssh/github-actions-<slug>` if it is missing and authorises it on the VPS
(`restrict` line, added once, after a dated copy of `authorized_keys`), pins `SSH_KNOWN_HOSTS` from
the VPS key the workstation has already trusted (`ssh-keygen -F`), generates `POSTGRES_PASSWORD`,
`PAYLOAD_SECRET` (and `BETTER_AUTH_SECRET` if the site keeps `accounts`), and
asks, without displaying them, for the `BOOTSTRAP_ADMIN_*` values and the Stripe test keys (skipped
if `deploy.payments` is `false`). It displays no secret, but it shows the **key fingerprint**, to
note down for step 10. It can be run again: an existing secret is kept; `--replace <NOM>` remakes
one (never `POSTGRES_PASSWORD`, which the database keeps). New key: delete the file, run it again,
then remove the old line from the VPS.

## 8. GitHub variables — Owner

Those that `init-site` lists (`github.variables`): `PRODUCTION_HOST` = the domain, `VPS_IPV4`,
`STRIPE_MODE=test`, `EMAIL_MODE=simulated`, `PUBLIC_INDEXING=false`,
`PRODUCTION_DEPLOY_ENABLED=false`. Live Stripe secrets and `SMTP_URL`: at opening.

## 9. Stripe test webhook — Owner

In Stripe, test mode: endpoint `https://<domaine>/api/commerce/webhook`, events
`checkout.session.completed`, `checkout.session.async_payment_succeeded`,
`checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`. Its test
secret key goes in `STRIPE_TEST_SECRET_KEY`, the endpoint's signing secret in
`STRIPE_TEST_WEBHOOK_SECRET` ([COMMERCE.md](COMMERCE.md)). Without `payments-stripe`: skip.

## 10. infra-traefik registry

In infra-traefik, follow steps 5 and 6 of « Ajouter un site » in its README: add the entry printed
by `init-site` to `sites.json`, putting in the fingerprint from step 7, then
`python3 scripts/sites.py generate` and its tests. After the owner's approval (commit, then push),
wait for infra-traefik's green deployment: it installs the backup, the Alloy configuration, the
alerts and the external check for the new site. From that push on, the
« Sauvegarde hors serveur en retard » alert also fires, until the site's first backup.

## 11. First deployment — the same day

As soon as step 10 is live, the missing site triggers the « Conteneur arrêté » alert and makes the
nightly backup fail: deploy without waiting.

1. Set `PRODUCTION_DEPLOY_ENABLED=true`, then run `Deploy production` (or push to `main`, with the
   owner's approval). If DNS has not propagated yet, run it again later.
2. Check: HTTPS certificate, `/api/health`, `/fr`, `/en`, `/admin`; first administrator sign-in
   and two-factor authentication enrolment; health of the protected site before and after
   (deployment logs); `Monitor production` green.
3. Orders: the starter has no sales module (catalogue, cart); without one, no payable order
   happens in production. The flow is checked by CI: `browser` job
   (`tests/e2e/orders.spec.ts`: private link, simulated payment, paid tracking, administration) and
   `web` job (simulated payment over HTTP), green on the deployed commit. When the site has its own
   sales module: an order with the Stripe test card `4242 4242 4242 4242`, status « Payé »,
   tracking, simulated email visible in the administration (« Emails de commande »).
4. Run infra-traefik's `Off-site backup` workflow: the site's first backup clears the
   « Sauvegarde hors serveur en retard » alert without waiting for the night.

## 12. The next day

Step 7 of « Ajouter un site » (infra-traefik README): nightly backup green and containing the
site, Monday restore test green, external check green, no alert.

## Before opening to the public

- [ ] Real content, prices and legal pages, approved for the business; sample texts replaced.
- [ ] Order settings checked (opening, shipping countries, email notified on each order).
- [ ] Real emails: sending domain verified, SPF, DKIM and DMARC, `SMTP_URL`, `EMAIL_FROM`,
      `Send test email` workflow received, then `EMAIL_MODE=smtp` and redeployment; outbox of the
      trials reviewed first.
- [ ] Test orders removed by the `Purge test data` workflow (never by hand).
- [ ] Live Stripe: account ready, live endpoint with the same events, `STRIPE_LIVE_*` secrets,
      `STRIPE_MODE=live`, redeployment, preflight read, real check payment by the owner.
- [ ] Aliases (`PRODUCTION_ALIASES`, DNS first) and `Check domain cutover` green.
- [ ] « Site en maintenance » unchecked in the settings, then `PUBLIC_INDEXING=true` and
      redeployment; sitemap and canonical URLs checked.
- [ ] Audience measurement (optional): site added in Umami, `analytics` in
      `site.config.json` filled in, privacy policy completed (25-month retention and amount of
      paid orders included: the analytics texts of `src/site/legal-texts.ts`).
- [ ] Who suspends orders in case of an incident, and how to roll back
      ([deploy/README.md](deploy/README.md), « Rolling back a release »).

## Remove a site

Infrastructure side: infra-traefik README, « Retirer un site » (registry entry, `generate`, then
snapshots forgotten by `retire_tag` on the owner's decision). The site's Grafana external check is
deleted automatically by the Grafana workflow that follows the push. Each deletion (volumes, key,
DNS, repository) needs the owner's approval at the time it is done.

## Update a site from the starter

The starter is the source of the code shared by all sites. **A shared fix is made first in the
starter**, then each site picks it up; never the other way round (a fix found in a site is redone
in the starter).

The starter is split into bricks: `deploy` (the deployment tool and the update command), `core`
(the base) and one brick per module (`orders`, `payments-stripe`, `addresses`,
`customer-uploads`…). `starter.json` says which files belong to which brick; the site's own files
(`site.config.json`, `src/site`, the migrations, `public`, the styles, the home page, the
documentation…) belong to none and are never touched. Each site records in `.starter.json` the
starter version it is based on and its bricks.

In the site, on a clean working tree:

```sh
pnpm starter:update        # ou : node scripts/starter-update.mjs update [--to <version>]
```

The command fetches the starter and merges each file of the site's bricks between the recorded
version, the new version and the site's file (three-way merge): local adaptations are kept, a file
changed on both sides on the same lines becomes a conflict (`<<<<<<<` markers in the file, listed
in the summary). A new file in one of the site's bricks comes in; **a new brick never comes in on
its own**: the summary lists it as available (`pnpm starter:add <brique>` to install it). The
summary also lists the npm dependencies whose version differs, and warns when the schema may have
changed (migration to create, types to regenerate). Nothing is committed: review, resolve the
conflicts, run the tests, then commit with the owner's approval, using the pull request
description the command writes (path printed). While a conflict remains, the version is not
recorded (`pending` in `.starter.json`): once the conflicts are resolved,
`node scripts/starter-update.mjs update --continue` checks that no marker is left and records the
version.

A site that wants to keep its own version of a shared file lists it in `ignore` in `.starter.json`
(path or pattern, for example `tests/e2e/**`): it is never updated again (and the summary says so).
An existing site that does not have a `.starter.json` yet attaches to it once:
`node scripts/starter-update.mjs adopt <version du starter> <briques…>` (no other file
changed), then `pnpm starter:update`.
