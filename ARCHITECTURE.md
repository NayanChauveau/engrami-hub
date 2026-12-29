# Architecture: core, modules and site

The code is split into three layers. The **core** serves any site built on the same
model, the **modules** are optional parts (orders, payment, file uploads…) and the
**site** holds what belongs to this site only (texts, pages, identity).
`site.config.json` is the single source of the site's own values: name, domain,
languages, reference prefix, public paths of orders, deployment.

This organisation keeps a Next.js + Payload monolith: a single web container, one
PostgreSQL database, no added service.

## The three layers

```text
src/core/      core: site configuration, Payload (config, access, base
               collections), HTTP (CSP, request guards), email, logs,
               i18n, shared interface, module registry
src/modules/   optional modules, one folder per module
src/site/      what belongs to this site: texts, pages, messages, theming
src/app/       Next.js routes: re-exports of the modules or of the site (module
               pages are wrapped in the site's frame there, `shellPage`)
```

Rules checked by `tests/architecture.test.ts` (analysis of the TypeScript AST,
type imports and dynamic imports included):

- the core imports neither a module, nor the site, nor `src/app`;
- a module imports another module only if it declares it in `dependsOn`, and
  never the site, `src/app` or the registry `src/modules/index.ts`;
- every folder of `src/modules` is listed in the registry;
- a `route.ts` file of `src/app/(frontend)/api` (except `csp-report`, `health`
  and `ready`, which belong to the core) only re-exports the handler of a
  module, and is listed in that module's `routes`;
- a file outside `src/modules` that imports a module (page, script, test) is
  listed in that module's `routes` or `files` and imports only that module and
  its dependencies: removing the module takes the file with it, leaving no broken import.

## The module registry

`src/modules/index.ts` lists the site's modules, one line each.
`pnpm module:remove <module>…` removes a module: its folder, its line, its
`routes` and its `files`; it refuses a module that a kept module depends on, and
prints the next steps (generated types, migration, remaining mentions). The deployment
secrets that only this module reads (`secrets` of the manifest, for example
`BETTER_AUTH_SECRET` for `accounts`) leave with it from `site.config.json`
(`deploy.requiredSecrets`, `github.secrets`), the workflows,
`docker-compose.prod.yml`, `.env.example` and the saved deployment plans:
a site without the module asks for them nowhere. The module's migrations
(`migrations` of the manifest) stay, except with `--delete-migrations`, kept for a
site that has never deployed it (`init-site` uses it). The CI job
`modules` removes each optional module in turn and runs the `static` test group
again. Each module describes what it brings in its `module.ts`
(`SiteModule`): collections, globals, Payload tasks, task queues, routes,
its own files, deployment secrets, migrations, email samples
(`emailPreviews`) and extensions offered to another module. `buildSiteConfig` assembles the
Payload configuration from these manifests.

| Module | Depends on | Role |
| --- | --- | --- |
| `orders` | — | Generic order: lines, payment, fulfilment, private tracking, emails (outbox), order settings, maintenance task |
| `customer-uploads` | — | Private files sent by customers: checking and re-encoding of photos, `customer-photos` collection |
| `accounts` | — | Visitor accounts: Better Auth in its own Postgres schema `auth` (bridge to Payload under `adapters/`) |
| `addresses` | — | Address suggestions (BAN in France, Photon in Belgium), `POST /api/addresses` |
| `payments-stripe` | `orders` | Stripe Checkout payment (test or live), simulated payment locally, webhook, new attempt |

### What the core provides for a visitor accounts module

A module that adds an authentication collection (such as `accounts`) relies on
generic points of the core, which do not name it and remain valid without
it: `isAdmin` and the "verified administrator" rule only recognise the
`users` collection (`src/core/payload/access.ts`); maintenance
(`src/core/http/maintenance.ts`) lets only these administrators through; the guard
of `/admin` (`src/core/admin/admin-guard.ts`, with `TotpGate`) sends any
user of another collection to `/admin/unauthorized`, whose replaced
view (`UnauthorizedView.tsx`) leads back to the site; `restrictPayloadInternals`
(`src/core/payload/internal-access.ts`) closes the `payload-*` collections and globals
to sessions outside `users`; GraphQL is disabled; and a manifest
declares its `secrets` and its `migrations` (`SiteModule`).

## The orders extension point

`orders` does not know what is sold. An order carries a `kind`, priced lines
(`lines`) and `details` that belong to the module that sells. That module
plugs in through the `extensions.orders` slot of its manifest, in two
ways:

- on the application side, an `OrderExtension`: reaction to events in the same
  transaction (`afterEvents`, for example a schedule recalculation), right to a
  new payment attempt, tracking view, lines added to emails,
  its own emails (`emailFor`, for example a confirmation
  with notices specific to what is sold), end-of-maintenance task;
- on the persistence side, an `OrderPersistenceExtension`: its real columns in
  the `orders` collection, the conversion of its `details`, its repositories, and the
  construction of its `OrderExtension` on each request.

`payments-stripe` fills the `payments` slot of the same extension point.
Without a payment module, `DisabledPaymentGateway` refuses to open any
payment. Without a module that sells, orders are of `kind` `plain` (lines and prices
only): this is the case of the starter, whose demo order
(`pnpm commerce:demo`) and integration tests use this type. An order of a
`kind` whose module is gone can be read and administered with empty `details`.

## Hexagonal architecture in each module

```text
src/modules/<module>/
  domain/        rules, aggregates, value objects, events: no outside import
  application/   use cases and ports (repositories, transaction, payment, email,
                 clock, signature, identifiers)
  adapters/      Payload, Stripe, SMTP, Sharp, HMAC, HTTP
  composition.ts the only place that wires the ports to the concrete adapters
  server.ts      access from Next.js
  module.ts      module manifest
```

A `domain` file imports only a `domain` folder; an `application` file
imports only a `domain` or `application` folder, of its own module or of a declared
module. No package, nor the core, nor an adapter; nor `process`, `Buffer`,
`fetch`, Payload or Stripe; nor `new Date()`, `Date.now()` or `Math.random()`:
the clock and the identifiers are injected.

`Order` is the order aggregate. Its methods protect the frozen amounts
(sum of the lines and delivery), the fulfilment transitions, the requirement of a
confirmed payment, the opaque payment identifiers and the acceptance of the
terms of sale. The `details` change only through `amendDetails`, which can emit an
extension event. The exposed states are copies.

The events (payment confirmed, fulfilment, refund, extension
event) become persistent notifications in the same transaction
as the change. A failure also cancels the payment deduplication and
the outbox.

`UnitOfWork` guarantees atomicity and serialises the operations that book
slots. Its PostgreSQL implementation uses the Payload transaction and an
advisory lock. An admin hook reuses the existing transaction: it does not
commit a second, independent transaction.

External effects keep their limits: creation of a payment session with an
idempotency key, emails resumed from the outbox, deletion of files
after the detachment is committed in the database. A provider outage does not justify
deleting a photo that may have been paid for. SMTP keeps the
delivery limits described in `COMMERCE.md`.

## Mapping and administration

The Payload generated types do not leave the adapters. The `orders` mapper
translates the generic columns and delegates those of the module that sells. The repositories
hydrate the internal fields the domain needs, even those hidden from the public
APIs. Public tracking returns a limited view after checking the token.

The hooks check the shape of the administration's inputs and call the
use cases; the transition and its invariants stay in the aggregate. The
repositories' writes carry an internal context so as not to re-enter the
hooks.

## Executable checks

`pnpm test` runs the full suite described in [TESTING.md](TESTING.md). The
fast loop `pnpm test:unit` includes the domain rules, the complete use
cases on in-memory adapters (`tests/support/in-memory-*.ts`), the
architecture tests above and the check of the site's own values
(`tests/site-values.test.ts`). `tests/commerce.integration.ts` checks the
real adapters and the administration hooks on a `_test` database;
`tests/commerce.http.ts` checks the HTTP contract.

A new rule first finds its place in the domain of the module concerned,
then gets an adapter if it adds a technical dependency. A new
thing to sell becomes a module that extends `orders`.
