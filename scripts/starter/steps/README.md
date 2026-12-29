# Kit migration steps

One `<YYYY-MM-DD-name>.mjs` file per kit change that needs more than copying files.
It exports `why` and `run(site)`. How to use: `STARTER.md`, « Update a site from the
starter ».

- `2026-12-24-ui-cedee-sans-usage` (K7a): `card`, `checkbox`, `dialog`, `native-select` and `select`, handed over
  to the sites; each site keeps the ones it imports, the others leave with their tests.
- `2026-12-25-vues-des-pages-au-site` (K6b): the views of the account and order pages move into
  `src/modules/<module>/site/`, their imports follow.
- `2026-12-25-exception-contrat` (K2e): a site's own `starter.json` gets
  `!packages/contract/**`.
- `2026-12-26-emplacements-au-site` (K6b-2): the default views of the account and
  pre-production slots move to the site; their contract stays in the core, `src/core/slots/<slot>.ts`.
- `2026-12-27-primitives-au-site` (K6c-1): the remaining interface components move into
  `src/site/ui/primitives/`, their imports follow; a component that nothing in the site imports leaves.

A step that rewrites imports goes through `../step-helpers.mjs` (`rewriteImports`, `moveAndFollow`),
the only import reader of the steps: it touches only real imports, never a string that
quotes a path, an import written in a string (a test's data) or a comment. The
update puts the copy of the target version next to the steps it plays.
- `2026-12-28-filtre-des-erreurs-en-paquet` (K4c): the error filter moves into
  `packages/errors/src/scrub.ts`, a kit package read by the site and its clients; the site's imports
  follow.
- `2026-12-29-pseudo-langue-en-paquet` (K4d): the pseudo-language moves into
  `packages/i18n/src/pseudo.ts`, a kit package read by the site and its clients; the site's imports
  follow.

A step that turns a core file into a kit package goes through `followToPackage` (same helper).
- `2026-12-30-realtime-en-module` (K8): live updates leave the core for the `realtime` module (the
  « realtime » building block); the site's imports follow; a site that uses it (`deploy.realtime`, or an import)
  ticks the building block, gets the manifest and registers the module; another loses the files and their tests.
