# `accounts` module: implementation plan

> **For agents:** REQUIRED sub-skill: superpowers:subagent-driven-development (recommended) or superpowers:executing-plans, task by task. Steps use checkboxes (`- [ ]`).

**Goal:** an optional `accounts` module that gives visitors an account through a magic link, completely separate from admin accounts.

**Architecture:** Better Auth (Postgres schema `auth`) handles identity and sessions. A Payload authentication strategy turns the Better Auth session into the `req.user` of a `customers` collection. The module follows the starter's hexagonal architecture. The core only gets generic changes, valid without the module (list below).

**Stack:** Next.js 16.4, Payload 3.90.2, `@payloadcms/db-postgres`, Better Auth 1.7.x (`magicLink` plugin), `node:test`, Playwright + axe.

**Spec:** `docs/superpowers/specs/2026-11-25-module-accounts-design.md`. Also read the spike report: `/Users/nayanchauveau/Documents/projets-perso/deckdock/docs/superpowers/specs/2026-11-25-spike-better-auth-payload.md`. It contains the configuration that worked, under `Config that worked`. A working copy of the spike exists in `/private/tmp/claude-501/-Users-nayanchauveau-Documents-projets-perso-anki-deckdock/1905c080-ce51-46b2-87d0-07e9a5258f64/scratchpad/spike-auth`. It is read as a reference; nothing is imported or copied from it without review.

## Global constraints

- **Commits**: only on the `feat/accounts` branch, created from `main`, and only if the owner has explicitly allowed it (rule in `AGENTS.md`). **Never** push or deploy.
- Read `AGENTS.md`, `ARCHITECTURE.md`, `TESTING.md` and `CODE_QUALITY.md` before coding. For the Next.js APIs, read `node_modules/next/dist/docs/` (this Next.js differs from the one you know).
- Better Auth is pinned to an **exact** `1.7.x` version, published at least 7 days ago, and a test checks the pin, as for `payload-totp`.
- Better Auth tables in the `auth` schema only (`database.schemaName: 'auth'`). No foreign key between `public` and `auth`.
- The visitor cookie is named `customer.session_token` (`advanced.cookiePrefix: 'customer'`). Never touch `payload-token`.
- The magic link is single-use and expires after **15 minutes** (`expiresIn: 900`).
- Secret: `BETTER_AUTH_SECRET`, at least 32 characters. `baseURL` and `trustedOrigins` are derived from the site's public URL already present in the configuration. No new URL variable.
- The core never imports the module (rule checked by `tests/architecture.test.ts`). The only changes to the core are: `isAdmin`, `maintenance.ts`, the generic `/admin` guard (and `TotpGate`), closing Payload's internal collections to sessions outside `users` (`restrictPayloadInternals`, rule R3d), the replaced "unauthorized" view (`UnauthorizedView`, rules R7c and R7e), the `secrets` and `migrations` fields of `SiteModule` (rules R7a and R7e) and GraphQL disabled (final review, M1).
- Each route under `src/app` only re-exports the module and is listed in its manifest's `routes`. The module's own tests are listed in `files`.
- Page paths, identical in both languages like `commande/`: `/{locale}/compte/connexion`, `/{locale}/compte`, `/{locale}/compte/supprime`.
- Visible texts in French and English, in `src/modules/accounts/messages.ts`. Code, comments and commit messages in English, as in the repository.
- The simulated e-mail mode **never** writes a link to the logs. The means that lets tests retrieve the link is only active outside production, and a test checks it.
- `pnpm test` must stay green, including the `modules` job, which removes `accounts`.
- The Better Auth ↔ Payload bridge (instance, strategy, collection, hooks) stays grouped under `src/modules/accounts/adapters/` and does not depend on the rest of the starter, so it can be extracted later as a plugin.
- Out of scope: password, Google, GitHub, device sign-in, Bearer tokens, link with `orders`, addresses, e-mail change.

## Points to watch

1. **Request from another site with the visitor cookie.** It is rejected by the strategy (same rule as Payload: allowed `Origin`, or `Sec-Fetch-Site` same-origin/same-site/none). Test in Task 3.
2. **Two simultaneous first requests from a new visitor.** A single `customers` document is created, with no visible error. Test in Task 3.
3. **Signed-in visitor who opens `/admin` with two-factor authentication active.** They land on `/admin/unauthorized`, never on `/admin/setup-totp`. Test in Task 1 (logic) and in Task 7 (HTTP).
4. **Magic link opened twice, or after 15 minutes.** The second attempt and the expired link show a clear message and open no session. Test in Task 4.
5. **Deletion interrupted halfway.** Better Auth user deleted but `customers` still present, or the reverse: a new attempt finishes without error, and the hook does not loop. Test in Task 5.

---

### Task 1: core — tell admin and visitor apart

**Files:**
- Modify `src/core/payload/access.ts`, `src/core/http/maintenance.ts`, and the hook point chosen for the `/admin` guard (preferably `src/core/http/proxy.ts`, already called on `/admin`).
- Tests: `tests/admin-access.test.ts`.

**Interfaces:**
- Produces: `isAdminCollectionUser(user: unknown): boolean` (true only if `user.collection === 'users'`) in `src/core/payload/access.ts`. `isAdmin(req)` uses it before reading `role`.
- Produces: the guard. Any authenticated session from a collection other than `users` on `/admin` (except `/admin/unauthorized`) is redirected to `/admin/unauthorized`, before payload-totp.

- [ ] **Step 1: failing tests** in `tests/admin-access.test.ts`:
  - `isAdmin` is false for `{ collection: 'customers', role: 'admin' }` and true for `{ collection: 'users', role: 'admin' }`;
  - `maintenanceState` blocks a `customers` visitor; write it with an extracted pure function if `maintenanceState` is not testable as is;
  - the guard redirects a `customers` user to `/admin/unauthorized` and lets `users` and the absence of a session through.
- [ ] **Step 2:** `pnpm test:unit`. Expected: FAIL.
- [ ] **Step 3: implement.** The core does not hard-code `accounts` or `customers`. The guard reasons about "a collection other than `users`".
- [ ] **Step 4:** run `pnpm test:unit`, `pnpm exec tsc --noEmit` and `pnpm lint`: everything must pass.
- [ ] **Step 5: commit** (if allowed): `feat(core): tell administrators from other signed-in users`.

### Task 2: module skeleton, Better Auth and `auth` migration

**Files:**
- Create:
  - `src/modules/accounts/module.ts`;
  - `src/modules/accounts/adapters/better-auth/auth.ts` (Better Auth instance);
  - `src/migrations/<horodatage>_accounts_auth_schema.ts`;
  - `tests/accounts.integration.ts`.
- Modify:
  - `src/modules/index.ts` and `starter.json` (`accounts` piece);
  - `package.json` and `pnpm-lock.yaml`;
  - `site.config.json`: `BETTER_AUTH_SECRET` in `github.secrets` and in the deployment's required secrets;
  - the configuration validation;
  - `scripts/github-secrets.sh`;
  - `tests/run.mjs`: test secret, new integration test, dropping the `auth` schema on resets;
  - the environment examples.

**Interfaces:**
- Produces: `getAuth(): Auth`, a single lazy instance. It creates its own small `pg` pool on `DATABASE_URL` (5 connections at most), with `schemaName: 'auth'`, `basePath: '/api/auth'` and `cookiePrefix: 'customer'`. The `magicLink` plugin is wired to a dummy sender here and replaced in Task 4.
- Produces: `accountsModule: SiteModule` (`name: 'accounts'`, `dependsOn: []`).

- [ ] **Step 1: failing tests.**
  - In `tests/accounts.integration.ts`, after the migrations, Better Auth's `getMigrations()` returns nothing to create or change, and the tables `auth.user`, `auth.session`, `auth.account`, `auth.verification` and `auth.rateLimit` exist.
  - A unit test checks that Better Auth is pinned to an exact version.
  - `tests/migrations.integration.ts` stays green.
- [ ] **Step 2:** run `pnpm test --group=<groupe des intégrations>`. Expected: FAIL.
- [ ] **Step 3: implement.**
  - Write the migration by hand from `getMigrations().compileMigrations()`, with imports as `import type` as in `initial`. The `down` runs `DROP SCHEMA IF EXISTS "auth" CASCADE`.
  - Enable Better Auth's rate limit with `storage: 'database'` and `advanced.ipAddress.ipAddressHeaders: ['x-real-ip']`.
  - Validate `BETTER_AUTH_SECRET` (at least 32 characters) at startup, in production.
- [ ] **Step 4:** run `pnpm test` (at least the unit, integration and migrations groups), `tsc` and `lint`. Everything must pass, and the `modules` job must stay green without `accounts`.
- [ ] **Step 5: commit:** `feat(accounts): Better Auth in its own auth schema`.

### Task 3: `customers` collection and Payload strategy

**Files:**
- Create:
  - `src/modules/accounts/adapters/payload/Customers.ts`;
  - `src/modules/accounts/adapters/payload/strategy.ts`;
  - the migration generated by `pnpm db:migrate:create accounts-customers`, reviewed, with imports as `import type`.
- Modify: `module.ts` (`collections`).
- Tests: `tests/accounts.integration.ts`.

**Interfaces:**
- Produces: `Customers: CollectionConfig`, with the slug `customers` and the fields `authUserId` (text, unique, indexed) and `email` (e-mail). Rules:
  - `auth: { disableLocalStrategy: true, strategies: [betterAuthStrategy] }`;
  - `access.admin: () => false`;
  - `read` restricted to an admin or to the visitor themselves;
  - `create` and `update` refused through the API;
  - `authUserId` and `email` as `update: () => false` at field level;
  - `delete` restricted to an admin;
  - read-only in the admin, with the delete button.
- Produces: `betterAuthStrategy: AuthStrategy` (`name: 'better-auth'`). It returns `{ user: { ...customer, collection: 'customers', _strategy: 'better-auth' } }` or `{ user: null }`.
- Produces: `ensureCustomer(authUser: { id: string; email: string }): Promise<Customer>`, idempotent. On a conflict on the unique index, it reads again instead of failing.

- [ ] **Step 1: failing tests** (integration, `_test` database, Better Auth session created through the server API):
  - `customers me returns the customer for a valid session`;
  - `a request from another origin with the customer cookie is not authenticated` (point to watch 1);
  - `concurrent first requests create exactly one customer` (point 2);
  - `a customer cannot change authUserId or email`;
  - `a customer cannot read users or another customer`;
  - `an admin session is not a customer and a customer is not an admin`.
- [ ] **Step 2:** run the tests. Expected: FAIL.
- [ ] **Step 3: implement.** The anti-CSRF rule reuses Payload's (`csrf` from the config, `Sec-Fetch-Site`) and only applies to the cookie.
- [ ] **Step 4:** the tests pass, and so do `tsc` and `lint`.
- [ ] **Step 5: commit:** `feat(accounts): customers collection and Payload strategy`.

### Task 4: magic link sign-in

**Files:**
- Create:
  - `src/modules/accounts/application/`: `AccountEmails` port, `requestSignInLink` use case if the logic goes beyond the simple call;
  - `src/modules/accounts/adapters/http/auth-route.ts` (`toNextJsHandler`);
  - `src/app/(frontend)/api/auth/[...all]/route.ts`, which only re-exports `GET` and `POST`;
  - the FR/EN e-mail templates in `messages.ts`;
  - `emailPreviews` in the manifest;
  - `tests/accounts.http.ts`.
- Modify:
  - `getAuth()`: real `sendMagicLink`, `expiresIn: 900`, `trustedOrigins`;
  - `tests/run.mjs`: the module's HTTP stage.

**Interfaces:**
- Produces: the e-mail language, derived from the `callbackURL` (`/{locale}/compte`), with the site's default language otherwise.
- Produces: sending goes through the transport of `src/core/email/smtp.ts`, with the same settings as `auth-email.ts`. It is immediate, without an outbox. In simulated mode, there is no sending and no content in the logs.
- Produces: a test drawer outside production to retrieve the last link, modelled on `DEMO_ORDER_FILE` (file named by an environment variable). Its exact mechanism is left to the implementer, with two limits: it is inactive when `NODE_ENV=production`, and a test checks it.
- Produces: the handler keeps the starter's private headers (`no-store`) and body size limit.

- [ ] **Step 1: failing tests** (`tests/accounts.http.ts`, local production server like `commerce.http.ts`):
  - `magic link signs in and lands on /fr/compte`, with an e-mail in French, and the same in English;
  - `a used or expired link opens no session` (point to watch 4);
  - `sign-in request answers the same for known and unknown emails`;
  - `the test mailbox is ignored in production` (unit test);
  - `simulated mode logs no link`.
- [ ] **Step 2:** run the tests. Expected: FAIL.
- [ ] **Step 3: implement.**
- [ ] **Step 4:** the tests pass, as well as `csp.test.ts`, `architecture.test.ts` and `modules.test.ts`.
- [ ] **Step 5: commit:** `feat(accounts): sign in with a magic link`.

### Task 5: account deletion

**Files:**
- Create: the `deleteAccount` use case (application), the `afterDelete` hook of `Customers` and the FR/EN confirmation e-mail template.
- Modify: `getAuth()` (`user.deleteUser.enabled` with `sendDeleteAccountVerification`).
- Tests: `tests/accounts.integration.ts` and `tests/accounts.http.ts`.

**Interfaces:**
- Produces: « Supprimer mon compte » sends a confirmation e-mail. The link deletes the Better Auth user, which also deletes their sessions and accounts in cascade in `auth`, then the `customers` document, then redirects to `/{locale}/compte/supprime`.
- Produces: the `afterDelete` hook of `customers` deletes the Better Auth user, unless `req.context.accountsDeleting === true`. Both paths are idempotent.

- [ ] **Step 1: failing tests:**
  - `confirmed deletion removes auth user, sessions and customer`;
  - `admin deletion of a customer removes the auth user`;
  - `deletion resumes after a partial failure without looping` (point to watch 5);
  - `deletion link without confirmation does nothing`.
- [ ] **Step 2:** run the tests. Expected: FAIL.
- [ ] **Step 3: implement.**
- [ ] **Step 4:** the tests pass.
- [ ] **Step 5: commit:** `feat(accounts): delete an account, confirmed by email`.

### Task 6: account pages

**Files:**
- Create:
  - `src/modules/accounts/ui/`: "receive a link" form, "My account" page, "account deleted" page;
  - the pages `src/app/(frontend)/[locale]/compte/connexion/page.tsx`, `src/app/(frontend)/[locale]/compte/page.tsx` and `src/app/(frontend)/[locale]/compte/supprime/page.tsx`, which re-export the module and are listed in `routes`;
  - `tests/accounts.ui.test.tsx`;
  - `tests/e2e/accounts.spec.ts`.

**Interfaces:**
- The "My account" page shows the e-mail and offers: sign out, sign out of all devices (`revokeSessions`), delete the account. Without a session, it redirects to `/{locale}/compte/connexion`.
- During maintenance, these pages show `MaintenancePage`, like `commande/acces`. Their metadata is neutral and they are `noindex`.
- Components from the existing design system only (`DESIGN_SYSTEM.md`).

- [ ] **Step 1: failing tests:**
  - with React Testing Library: the form sends the e-mail and shows the neutral message; the "My account" page shows the e-mail and the three actions;
  - with Playwright: sign-in by link through the test drawer, sign-out, deletion request then confirmation, with an axe WCAG 2.1 AA audit of the three pages in French and English, with no overflow at 390 px;
  - an account page under maintenance shows the maintenance page.
- [ ] **Step 2:** run the tests. Expected: FAIL.
- [ ] **Step 3: implement.**
- [ ] **Step 4:** the relevant `pnpm test` groups pass, including the Lighthouse budget if it measures these pages.
- [ ] **Step 5: commit:** `feat(accounts): account pages`.

### Task 7: deployment, module removal and documentation

**Files:**
- Modify:
  - `docker-compose.prod.yml`: add `Path(/api/auth/sign-in/magic-link)`, `Path(/api/auth/magic-link/verify)` and `PathPrefix(/api/auth/delete-user)` to the `-auth` router, without touching `get-session` or `sign-out`;
  - `scripts/remove-module.mjs`: for `accounts`, show the instruction to complete the removal migration with `DROP SCHEMA IF EXISTS "auth" CASCADE` and flag the Traefik lines;
  - `ARCHITECTURE.md`, `STARTER.md`, `deploy/OPERATIONS.md`, and `AGENTS.md` if a new rule is needed.
- Tests: `tests/test_auth_rate_limit.py`, `tests/remove-module.test.ts`, and a "visitor on `/admin`" HTTP test.

- [ ] **Step 1: failing tests:**
  - the `-auth` router covers the three paths and neither `get-session` nor `sign-out`;
  - removing `accounts` shows the `DROP SCHEMA` instruction;
  - HTTP: a signed-in visitor who opens `/admin` lands on `/admin/unauthorized`, with two-factor authentication active and in bypass mode (point to watch 3).
- [ ] **Step 2:** run the tests. Expected: FAIL.
- [ ] **Step 3: implement and document.** In `STARTER.md`, state that a site that has never deployed the module deletes the module's two migrations before its first deployment.
- [ ] **Step 4:** all of `pnpm test` passes, including the `modules` job.
- [ ] **Step 5: commit:** `feat(accounts): rate limits, module removal and docs`.
