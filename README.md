# Engrami hub

The code of [engrami.app](https://engrami.app), the site where people publish and find Anki decks
that update themselves. Authors write a deck as text files in a GitHub repository; their CI sends
each new version to the hub, which checks it and serves it. Learners follow a deck from its page,
and the Engrami add-on keeps it up to date in Anki without touching their progress.

The deck format, the `engrami` command line tool, the GitHub Action and the Anki add-on live in
[NayanChauveau/engrami](https://github.com/NayanChauveau/engrami). The hub is the site and its
API: catalogue, deck pages, accounts, publishing and serving decks to the add-on.

**Stack:** Next.js 16, TypeScript, Payload CMS 3, PostgreSQL, Tailwind; Python 3.13 runs the deck
checker.

## Run it locally

You need Node.js 24 (`nvm use`), pnpm through Corepack, Docker with the engine running, and
Python 3.13 or newer.

```sh
pnpm install --frozen-lockfile
pnpm dev:setup   # .env, PostgreSQL, migrations, demo content, local admin
pnpm dev
```

- Site: http://localhost:3400 (redirects to `/fr`)
- Administration: http://localhost:3400/admin (`admin@local.test`, the password is printed by
  `pnpm dev:setup`)

`pnpm seed:catalogue` fills the local database with demo decks, follows and reviews. To sign in as
a visitor, add `ACCOUNTS_TEST_MAILBOX=storage/accounts-mailbox.jsonl` to `.env` (or `.env.local`):
the magic links are written there instead of being emailed. `pnpm db:stop` stops the database and
keeps its data.

## Tests

```sh
pnpm test:unit   # about a minute, no database
pnpm test        # everything: PostgreSQL, production build, HTTP, browser, performance
```

`pnpm test --group=<group>` runs one group. Groups and details are in [TESTING.md](TESTING.md).
Lint and types: `pnpm lint`, `pnpm format:check`.

## Where the code is

- `src/modules/decks/`: everything Engrami-specific (publishing, catalogue, deck pages, follows,
  reviews, moderation, the add-on's API), split into `domain`, `application`, `adapters` and `ui`.
- `src/site/`: the site's own pages and texts (home, guide, legal texts, header and footer).
- `content/guide/{fr,en}/`: the guide pages, in Markdown.
- `site.config.json`: the site's settings.
- `vendor/engrami/`: a copy of the checker from the `engrami` repository, updated with
  `node scripts/vendor-engrami.mjs`.

The hub is built on a private site kit. The files that come from it are listed in `starter.json`
and are updated from the kit, so please don't change them here: open an issue instead.

The layers and their rules are described in [ARCHITECTURE.md](ARCHITECTURE.md) and
[CODE_QUALITY.md](CODE_QUALITY.md), the UI components in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).

## License

The Engrami-specific code (the `decks` module, the site's own pages and texts, the guide) is
AGPL-3.0-or-later. The files that come from the private site kit are not covered, and
`vendor/engrami/` is MIT. The exact scope is in [LICENSE](LICENSE), the full AGPL text in
[LICENSE-AGPL](LICENSE-AGPL).

## Contributing

1. Open an issue first for anything larger than a small fix, so we can agree on the approach.
2. Work on a branch, with tests for what you change, and run `pnpm test:unit` plus the groups you
   touched.
3. Open a pull request against `main`, with a [Conventional Commits](https://www.conventionalcommits.org)
   title (`fix(decks): …`, `feat(site): …`). The CI runs the tests on it.

Every merge to `main` deploys engrami.app. Operations (deployment, backups, moderation) are
described in [deploy/README.md](deploy/README.md), [deploy/OPERATIONS.md](deploy/OPERATIONS.md)
and [docs/moderation.md](docs/moderation.md).
