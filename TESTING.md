# Automated tests

After `pnpm install` and `pnpm exec playwright install chromium` (once), with Node 24, Python 3 and Docker running:

```sh
pnpm test
```

This is the reference check, the same locally and in GitHub Actions.
It fails as soon as a check fails, prints the step and the last logs,
then cleans up its resources. No test configuration or external key to provide.
The first run may download PostgreSQL and compile Next.js.

## What the command checks

| Level | Checks |
| --- | --- |
| Domain | Amounts, transitions and values of orders, references |
| Application | Complete order and payment in memory, idempotency, notifications and rollback |
| Architecture | Imports of the domain and use cases pointing inward; routes with no direct access to the ORM/Stripe |
| React, without a browser | Order tracking, simulated payment and new attempt, private link, address suggestions |
| Real PostgreSQL | Migrations (empty database migrated identical to the expected schema, no pending migration), first account, two administrators, permissions, translations, media, concurrent transactions, admin orders and outbox |
| Real HTTP | FR/EN and admin pages on a production build; legal pages, 404, `robots.txt`, headers; signed access, tracking and simulated payment of a demo order on a local server; protection of private files and cookies |
| Browser (Chromium, Playwright) | axe WCAG 2.1 AA audit of the home page, of order access and tracking, of the legal pages and of the 404 in FR/EN; no overflow at 390 px; journeys: private link, simulated payment, paid tracking, order administration. Address suggestions are intercepted, no external service is called |
| Performance (Lighthouse, Chromium) | Budget of the key pages (`/fr`, `/fr/mentions-legales`) on the production build, see below |
| Quality | Payload generation, TypeScript, ESLint, build with no database available and unit tests of the deployment scripts |

Components are mounted with React Testing Library and jsdom, on top of the
`node:test` engine already in use. Assertions bear on their visible
behaviour and the expected HTTP exchanges.

## Performance budget

```sh
pnpm test --group=performance
```

Lighthouse (`lighthouse`, exact version in `package.json`) measures the key pages on the
production build served by `next start`, with Playwright's Chromium, in its default mobile
emulation (Moto G Power, simulated slow 4G). Each page is measured three times and the
median is compared to the budget in `tests/support/performance-budget.ts`:

| Measure | Budget |
| --- | --- |
| Performance | ≥ 90 |
| Accessibility, best practices | ≥ 95 |
| SEO | ≥ 90 |
| Largest Contentful Paint | ≤ 2.5 s |
| Cumulative Layout Shift | ≤ 0.1 |
| Total page weight | ≤ 1,500 KB |

The site is measured as it will be once open: maintenance unchecked
(`tests/performance.setup.ts`), indexing enabled (`PUBLIC_INDEXING=true`), demo
content (`src/scripts/seed.ts`). A page over budget makes the group fail; the table of
medians is shown in the terminal, in the summary of the CI job `lighthouse` (`performance.yml`, every
night if `main` has changed, or started by hand from the Actions tab; never on every push), and the
audits that cost points are listed. Do not lower the budget to make a page pass:
fix the cause, or add a justified exception (`exceptions` in the list of pages).
`PERFORMANCE_RUNS=1` speeds up an exploratory measurement. The measured pages are set in the
same list; each page adds about 20 s.

## Isolation and cleanup

The runner `tests/run.mjs` creates an ephemeral PostgreSQL container, with no persistent
volume, on a random port bound only to `127.0.0.1`. It applies the
migrations then uses separate databases for each scenario. The
passwords are random, the data fictitious, the files in a temporary folder.
It replaces the database connection and disables external providers and automatic jobs.

The Next servers use their own temporary ports, cache and TypeScript
configuration. The usual development server and its database are not used.
Payment simulation stays forbidden in production: the HTTP payment test
therefore uses an isolated development server, while the public rendering is
checked on the production build.

Cleanup also runs after a failure or Ctrl+C: the processes it created are stopped,
only the container it created and the temporary files are deleted. If the system
is forcibly shut down, a `<slug>-tests-*` container (slug from `site.config.json`) may remain: remove it by its exact name.
Never use a global Docker cleanup.

## Fast loop and CI

```sh
pnpm test:unit
```

This variant needs neither Docker nor a server. It covers domain, application,
targeted adapters, architecture and React components. It is for use while working;
`pnpm test` validates the complete change.

The CI runs `pnpm test`, checks that the generated files are up to date and keeps
its separate job validating the Docker image, deployment and persistence.
An application change validated by this suite does not call for a new round
of manual checks without a specific identified risk.

## Deferred

Browser tests (visual rendering, responsiveness and compatibility), payment on
the real Stripe sandbox account, real emails and restoring a
backup remain separate checks. The suite depends on none of
these services. The backup encryption test is skipped if GPG is not
installed locally; it runs on the CI runner equipped with GPG.

Address suggestions are covered without an external network: simulated IGN and
Photon responses, filtering by country, cache and rate, HTTP protection, debounced
typing, selection filling the three fields, manual editing,
provider unavailability and an outdated response ignored. The tests use
the real shadcn/Base UI components, without mocking the Combobox.
