// The site's part of the dead-code check (knip.config.ts, from the starter): only what knip and
// its plugins cannot find alone. Each entry says who runs the file.
import type { SiteKnip } from './knip.config'

export default {
  root: {
    entry: [
      // `pnpm seed:catalogue` runs it with `pnpm payload run` (README, « Catalogue de
      // démonstration »). It sits by the test helpers it builds its decks with: the production
      // image has no tests/ folder (.dockerignore).
      'tests/support/seed-catalogue.ts',
    ],
  },
} satisfies SiteKnip
