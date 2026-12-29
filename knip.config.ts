// Dead code (knip, https://knip.dev): unused files, exports, types and dependencies. Checked by
// scripts/dead-code.mjs, as a ratchet on dead-code.json (per site): see TESTING.md, « Code mort ».
//
// The entry points below are the starter's, shared by every site. A site adds its own (its app,
// its packages, its scripts) in knip.site.ts, per site, optional: see `SiteKnip`.
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { KnipConfiguration, WorkspaceProjectConfig as Workspace } from 'knip'

/**
 * What a site adds (knip.site.ts, `export default { … } satisfies SiteKnip`): `root` goes into the
 * site's own workspace (lists appended to the starter's, plugin settings merged), `workspaces`
 * are the site's other workspaces (mobile/, packages/*), as knip takes them.
 */
export interface SiteKnip {
  root?: Workspace
  workspaces?: Record<string, Workspace>
}

// A stylesheet's imports (Tailwind, fonts) are dependencies of the site.
const css = (text: string) =>
  [...text.matchAll(/@(?:import|plugin)\s+(?:url\()?['"]([^'"]+)['"]/g)]
    .map(([, source]) => `import '${source}';`)
    .join('\n')

const root: Workspace = {
  entry: [
    // Loaded by Payload and Next by name, not by an import.
    'src/payload.config.ts',
    'src/app/(payload)/admin/importMap.js',
    // Run with `pnpm payload run <file>` (package.json, CI, docs).
    'src/scripts/*.ts',
    // The starter's public surface: a slot's default, kept for the sites that do not fill it;
    // components a site may use (shadcn); admin components that Payload loads by their path.
    'src/core/slots/*.{ts,tsx}',
    'src/core/ui/**/*.{ts,tsx}',
    'src/core/admin/components/*.tsx',
    // A module's public surface, for the site's own modules: what they may import from it.
    'src/modules/*/{api,server}.ts',
    // The logic and words of the preproduction's access page (K6a), for a site's own page.
    'src/core/http/stage-access-page.ts',
    // Run once by hand, to make a new site (STARTER.md). The other tools are found from
    // package.json and the CI workflows.
    'scripts/init-site.mjs',
    // Run by hand after changing the site's secrets (deploy/README.md, optionalSecrets).
    'scripts/workflow-secrets.mjs',
    // The starter's migration steps: each loaded by its path, by the update tool
    // (scripts/starter/steps.mjs, playSteps), never imported.
    'scripts/starter/steps/*.mjs',
    // Run by path, never imported: pnpm audits (scripts/qualite/audits.mjs) and a site's pre-lot
    // start each quality tool with `node`; they have no pnpm command of their own (8 December 2026).
    'scripts/qualite/*.mjs',
    // The design system's tools, run by path (tests/run.mjs, a site's package.json), and the ESLint
    // rule a site's app loads by its path (DESIGN_SYSTEM.md, « Les outils du design system »).
    'scripts/design-system/{garde,hand-values,comparer}.mjs',
    'scripts/design-system/no-hand-values.cjs',
    // The tests, by their kinds (tests/run.mjs, tests/site-suite.mjs).
    'playwright.config.ts',
    'tests/performance.ts',
    // Per site, when they exist: the site's tests (tests/run.mjs) and its part of this file.
    ...['tests/site-suite.mjs', 'knip.site.ts'].filter((file) => existsSync(file)),
    'tests/*.{test,integration,http,setup,tasks,check}.{ts,tsx}',
    'tests/e2e/**/*.spec.ts',
  ],
  project: ['**/*.{js,mjs,cjs,jsx,ts,tsx,mts,cts,css}'],
  // Their configurations need the environment of a run (PAYLOAD_SECRET, E2E_ORIGIN): the entry
  // points above stand in for what they would give.
  payload: { config: [] },
  playwright: { config: [] },
  // Generated (pnpm generate:types).
  ignore: ['src/payload-types.ts'],
}

/**
 * The app's socle (the kit's `app` piece, mobile/src/core): its whole surface, whatever a site's
 * app uses of it today. Added to the site's own `mobile` workspace when the site has the piece.
 */
const appSocle: Workspace = { entry: ['src/core/*.{ts,tsx}'] }

const lists = ['entry', 'project', 'ignore', 'ignoreDependencies', 'ignoreBinaries'] as const

/** The starter's workspace with a site's additions: lists appended, other settings merged. */
export function withSite(base: Workspace, site: Workspace = {}): Workspace {
  const merged: Workspace = { ...base, ...site }
  for (const key of lists) {
    const all = [base[key], site[key]].flat().filter((value) => value !== undefined)
    // Each list keeps its own kind of items (globs, or names and patterns).
    if (all.length) Object.assign(merged, { [key]: all })
  }
  return merged
}

export default async function config(): Promise<KnipConfiguration> {
  const file = resolve('knip.site.ts')
  const site: SiteKnip = existsSync(file)
    ? ((await import(pathToFileURL(file).href)) as { default: SiteKnip }).default
    : {}
  return {
    // An export used in its own file is not dead code, only exported for no one.
    ignoreExportsUsedInFile: true,
    compilers: { css },
    workspaces: {
      '.': withSite(root, site.root),
      ...site.workspaces,
      ...(existsSync('mobile/src/core')
        ? { mobile: withSite(appSocle, site.workspaces?.['mobile']) }
        : {}),
    },
  }
}
