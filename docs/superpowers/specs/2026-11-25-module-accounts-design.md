# `accounts` module: visitor accounts (design)

Date: 2026-11-25. Status: implemented on the `feat/accounts` branch (final review addressed), waiting to be merged.

## Intent

Today the starter only has administration accounts (Payload, `users` collection,
two-factor authentication). Several sites need **visitor accounts**:

- the **DeckDock hub**: accounts for authors and learners, who pick their decks on the
  site and then link their Anki plugin;
- **an existing e-commerce site**: a classic e-commerce customer account (order history, addresses).

So we build these accounts once, in the starter, as an **optional module**
`accounts` (line P3 of the `infra-traefik` TODO). Each site keeps it or removes it with
`pnpm module:remove accounts`.

## Goals (first version)

- A visitor signs in with a **magic link** received by e-mail. The first sign-in creates the
  account: there is no separate sign-up.
- A « Mon compte » page lets the visitor see their e-mail, sign out, sign out of
  all their devices and delete their account (GDPR).
- Visitor accounts are **completely separate** from admin accounts. A visitor never gets
  into `/admin`, and an admin is never seen as a visitor.
- Administrators see the list of visitor accounts in the Payload admin, read-only,
  and can delete one.
- Pages and e-mails exist in French and English, like the rest of the starter.

## Out of scope (later versions)

- Password, Google and GitHub. The module must allow adding them later without
  breaking anything (owner's decision: stay as simple as possible for now).
- The link with `orders` (« Mes commandes ») and saved addresses: a later
  step, for e-commerce sites.
- E-mail change.
- Device code sign-in (Anki plugin) and "Bearer" tokens: they are specific
  to the hub and will be added in the hub. Payload's `auth.jwtOrder` setting is therefore not
  changed in this version.

## Non-goals

- A flaw that would let a visitor act on the admin, or a third-party site act on behalf
  of a signed-in visitor.
- A module that cannot be removed cleanly, or that breaks the starter once removed.
- A dependency on an external authentication service, paid or not.

## Approaches considered

1. **Payload's built-in authentication** on a `customers` collection. It handles the
   password, verification and reset, but not the magic link, nor Google and GitHub,
   nor real rate limits, nor device sign-in. Those parts would have to be rewritten,
   and they are the most delicate ones.
2. **Better Auth built into the module, linked to Payload through a Payload authentication
   strategy.** This is the approach **chosen by the owner**. Better Auth provides the magic
   link today, and tomorrow the password, OAuth, two-factor authentication and
   device sign-in. It is free, self-hosted, and its data stays in the
   site's Postgres.
3. **Third-party plugin `@delmaredigital/payload-better-auth`.** It needs less code, but it is
   maintained by a single person, still at 0.x with a schema that changes often, and it
   mixes admins and visitors in the same collection. It was rejected.

A throwaway spike (`deckdock/docs/superpowers/specs/2026-11-25-spike-better-auth-payload.md`)
validated approach 2 on this starter: Better Auth 1.7, Payload 3.90.2, Next 16.4.

## Design

### Breakdown

```text
src/modules/accounts/
  domain/        règles du compte (ex. : un compte supprimé n'existe plus) — sans import extérieur
  application/   cas d'usage : connexion par lien, suppression du compte ; ports (auth, comptes, email)
  adapters/
    better-auth/ instance Better Auth, envoi du lien, crochets
    payload/     collection `customers`, stratégie Payload `better-auth`
    http/        gestionnaire `/api/auth/[...all]`
  ui/            formulaire « recevoir un lien », page « Mon compte »
  composition.ts, server.ts, messages.ts, module.ts
```

The module follows the starter's architecture (`ARCHITECTURE.md`): `SiteModule` manifest, routes
re-exported from `src/app`, import rules checked by `tests/architecture.test.ts`,
registration in `starter.json` and in the `src/modules/index.ts` registry.

The Better Auth ↔ Payload bridge (strategy, collection, hooks) stays grouped and without dependency
on the rest of the starter, so it can one day be extracted as a published Payload plugin (the
owner's idea, not planned).

### Data

- **Better Auth** owns its tables in a separate Postgres schema, `auth`
  (`database.schemaName: 'auth'`): `user`, `session`, `account` and `verification`. Payload's
  migrations ignore this schema, which the spike checked.
- **Payload** owns the `customers` collection:
  - `authUserId` (unique, indexed, not editable);
  - `email` (not editable by the visitor);
  - the creation dates.

  The collection's rules:
  - `auth: { disableLocalStrategy: true, strategies: [betterAuthStrategy] }`;
  - `access.admin` refused;
  - read for an admin or for the visitor themselves;
  - no creation or update through the API by a visitor;
  - deletion restricted to an admin, or to the visitor through the dedicated use case.
- There is **no foreign key** between `customers` and `auth.user`: drizzle would drop it. Consistency
  is ensured by the code (see Deletion).

### Migrations

Better Auth's tables are created by a **hand-written Payload migration**. Its SQL is
produced by Better Auth's `getMigrations().compileMigrations()`, then reviewed. The existing `migrate`
service thus stays the only deployment step: nothing changes in the `ops` image or in
`release.py`.

A test checks that a migrated database leaves nothing for Better Auth to create (`getMigrations()`
returns nothing). At each Better Auth version bump, we produce a new migration from
the diff.

Tests that reset the database also drop the `auth` schema, because `migrate:fresh` only
touches the `public` schema.

### Sign-in

1. The visitor enters their e-mail on `/{locale}/compte/connexion`.
2. Better Auth (`magicLink` plugin) sends a single-use link, which expires after
   15 minutes. The e-mail goes through the starter's e-mail adapter (SMTP, or simulated mode visible
   in the admin) and exists in French and English.
3. The link opens a session and redirects to `/{locale}/compte`. If the Better Auth user
   does not exist yet, it is created, then the matching `customers` document. Creation by a
   `databaseHooks.user.create.after` hook or on the first request: the choice is left to the
   builder, with idempotent creation (no failure if two requests arrive together).
4. The session cookie is named `customer.session_token` (`HttpOnly`, `SameSite=Lax`, `Secure` over
   HTTPS). It is distinct from `payload-token` on the admin side.

The form always gives the same answer, whether the e-mail has an account or not (« Si cette
adresse est valide, un lien vient d'être envoyé »).

### Payload strategy

The `better-auth` strategy reads the Better Auth session from the headers and returns the
`customers` document as `req.user`. It **applies the same anti-CSRF rule as Payload** before
accepting the cookie: `Origin` present in the allowed origins, or `Sec-Fetch-Site`
same-origin, same-site or none. The spike showed that, without this rule, a request sent
from another site got through.

### Admin / visitor separation

- The core treats `req.user` as `User | Customer`. `isAdmin` (`src/core/payload/access.ts`) and
  `src/core/http/maintenance.ts` first check `req.user.collection === 'users'`.
- Full list of changes to the core, all generic (none names the module) and
  valid when it is removed:
  1. `isAdmin` and the "verified administrator" rule (`src/core/payload/access.ts`);
  2. maintenance (`src/core/http/maintenance.ts`);
  3. the `/admin` guard (`src/core/admin/admin-guard.ts`, `AdminGuard` provider placed before
     payload-totp's) and `TotpGate` (see Clarifications, point 2);
  4. the replaced "unauthorized" view (`UnauthorizedView.tsx`, texts in
     `src/core/admin/messages.ts`), whose button takes the visitor back to the site instead of a Payload sign-out
     that cannot close a visitor session;
  5. closing Payload's internal collections, `restrictPayloadInternals`
     (`src/core/payload/internal-access.ts`, point 8);
  6. the `secrets` and `migrations` fields of `SiteModule` (`src/core/modules/types.ts`), read by
     `module:remove`, `init-site` and `starter:add`;
  7. GraphQL disabled in the Payload configuration (no route mounts it; its resolvers
     would escape the REST guards).

  The matching wiring (provider, view) is in `src/core/payload/config.ts`.
- A visitor who opens `/admin` must see "unauthorized". With two-factor authentication
  active, payload-totp currently redirects them to `/admin/setup-totp`, without them being able to
  register anything there. The module adds a guard that sends a visitor to
  `/admin/unauthorized`, and a test checks it in both modes (two-factor authentication
  active or bypassed locally).

### Account deletion

« Supprimer mon compte » asks for confirmation by e-mail (see Clarifications, point 3), then:

1. deletes the Better Auth user (`deleteUser`). Their sessions and links disappear in
   cascade in the `auth` schema;
2. deletes the `customers` document in the same logical operation, through a hook. On a
   partial failure, a new attempt finishes the work without error.

Deleting a customer from the admin also deletes their Better Auth user.

Orders are not linked to accounts in this version, so nothing else is touched.
The `orders` step will have to define what is kept, or anonymised, on deletion.

### Security and limits

- Rate limits:
  - Better Auth, in production, on the link request and on its verification. `database` storage,
    to survive redeployments. `advanced.ipAddress.ipAddressHeaders` is aligned with
    the starter's request identity behind Traefik (`x-real-ip`);
  - the site's Traefik `-auth` router also covers `/api/auth/*`
    (`docker-compose.prod.yml`).
- `trustedOrigins` is the site's public URL. The `/api/auth` handler keeps the starter's private
  headers (`no-store`) and body size limit.
- Secrets:
  - `BETTER_AUTH_SECRET` (at least 32 characters) is added to the list of secrets in
    `site.config.json`, to the configuration validation and to `scripts/github-secrets.sh`;
  - the public URL is derived from the site's existing configuration.
- Better Auth version pinned, following pnpm's minimum release age rule.

### Tests

- Unit tests of the domain and use cases, with in-memory adapters.
- Integration tests on the `_test` database:
  - the `auth` migration;
  - the "nothing to create" check;
  - idempotent creation of the customer;
  - cascade deletion.
- HTTP tests:
  - magic link end to end in simulated e-mail mode;
  - `/api/customers/me` with and without a session;
  - CSRF refusal (foreign `Origin`);
  - a visitor sees neither `/admin` (two-factor authentication active or bypassed), nor `users`,
    nor `orders`;
  - an admin session is not a visitor;
  - non-editable fields.
- The CI `modules` job removes `accounts` and runs the tests again: the starter without the module stays
  green.
- Playwright: sign-in by link in simulated mode, sign-out, account deletion.
  Accessibility checked with axe.

### Documentation

Updated:
- `ARCHITECTURE.md` (modules table);
- `STARTER.md` (adding and removing, secret);
- `AGENTS.md`, if a new rule is needed;
- `deploy/OPERATIONS.md` (where to see and delete an account).

## Clarifications after review (Claude's choices, to be checked by the owner)

1. **Migrations.** They follow the starter's convention: a single shared folder,
   `src/migrations/`, which `module:remove` does not touch.
   - The module adds two migrations: the creation of the `auth` schema, written by hand, then the
     creation of `customers`, generated by `payload migrate:create`.
   - For a site that removes the module, `remove-module.mjs` already shows the "removal
     migration" step. We add to it the instruction to complete this migration with
     `DROP SCHEMA IF EXISTS "auth" CASCADE`, preceded, for any removed module that declares
     tasks, by deleting their rows in `payload_jobs_log` and `payload_jobs` (the
     next scheduled run is still waiting there in production and would make the
     conversion of the task enumeration fail). A site that has never deployed the module simply
     removes the two migrations before its first deployment (instruction in `STARTER.md`).
   - The "nothing to create for Better Auth" test lives in the module.
2. **Admin guard.** It goes in the core, in generic form: any authenticated
   user from a collection other than `users` who opens `/admin` is sent to
   `/admin/unauthorized`, before payload-totp's redirect. It does not mention `accounts`,
   so it stays valid and harmless without the module. It appears in the list of
   changes to the core ("Admin / visitor separation"): an admin provider
   (`AdminGuard`), placed before payload-totp's, and `TotpGate`, which spares payload-totp
   only for a user from another collection. An administrator who also has a visitor session
   remains the administrator: the visitor strategy steps aside for any session that Payload
   recognises after it.
3. **Deletion confirmation.** It goes through an e-mail, consistent with the magic link.
   « Supprimer mon compte » sends a confirmation link (Better Auth's deletion verification),
   with an e-mail template in French and English. The link deletes the account
   then shows an "account deleted" page. There is no password to ask for again, and a
   stolen session is not enough to delete the account.
4. **Traefik limits.** The site's `-auth` router only covers the link request, the
   link verification and the deletion request (`/api/auth/sign-in/magic-link`,
   `/api/auth/magic-link/verify`, `/api/auth/delete-user*`). `get-session` and sign-out are not
   part of it. The module may modify `docker-compose.prod.yml`, and `remove-module.mjs`
   flags these lines as remaining mentions to remove.
5. **E-mail language.** The page language travels with the request, in the return URL
   (`callbackURL` under `/{locale}/…`). `sendMagicLink` derives the e-mail language from it, with the
   site's default language if it is missing. Sending goes through the module's e-mail adapter
   (`adapters/email/account-emails.ts`), on the core's SMTP transport (`src/core/email/smtp.ts`),
   immediately, like the admin e-mails. In simulated mode it sends nothing and logs neither
   the address nor the link (a link is a sign-in); only a test mailbox, inactive in
   production, lets the tests read the link. It does not go through the orders outbox.
6. **Deletion from the admin.** A Payload `afterDelete` hook on `customers` deletes
   the Better Auth user. The visitor use case deletes the Better Auth user, then
   `customers` with a context flag that keeps the hook from looping. Both
   paths are idempotent.
7. **Maintenance.** Maintenance mode also applies to visitors: during maintenance,
   the account pages and `/api/auth` show maintenance like the rest of the site. Only
   admins get through.
8. **Payload's internal collections.** Payload adds its own collections after the plugins,
   and several accept any signed-in user (`payload-locked-documents`, `payload-folders`,
   `payload-preferences` and its `/:key` endpoints, `payload-migrations`, the
   `payload-jobs-stats` global). As soon as a visitor can sign in, they could read or write the
   admins' locks. The core (`src/core/payload/internal-access.ts`) therefore closes every `payload-*`
   collection or global, access rules and endpoints, to sessions from a collection other than
   `users`, on the already sanitised configuration. Admins and anonymous requests keep
   Payload's rules, and payload-totp keeps wrapping them. Being generic, this change to the
   core does not name the module.

## Left to the builder

- The exact names of files and routes, following the starter's conventions.
- Creating the customer: Better Auth hook or first request, with idempotent creation.
- The layout of the pages, from the existing design system's components.
- The precise wording of e-mails and messages, staying plain and clear.

## Estimate

About 3 to 4 days, versus 3 to 5 before the reduction to the magic link alone.
