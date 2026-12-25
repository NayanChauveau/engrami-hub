// The settings of the design system's tools (scripts/design-system/), read from site.config.json
// (`designSystem`, schema in src/core/site.ts). A site without them runs none of these tools: the
// kit's suite and its other sites stay as they were. What is code (where the canvas is, the boards
// a comparison draws) comes from the site's own module, named by `designSystem.module`.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * @typedef {{
 *   module?: string,
 *   components: { site: string, app?: string, contract?: string },
 *   classes: { prefix: string, stylesheet: string },
 *   boards: { prefix: string, extension: string, foundations: string[], aliases: Record<string, string> },
 *   guard: { ratchet: string, inProgress: string, alsoWrite?: { cwd: string, command: string[] } },
 *   handValues: { baseline: string, styles: string[], skippedStyles: string[], screens: string[] },
 *   compare?: { storybook: string, faces: string[], stylesheet?: string, captures?: string, tolerance: number,
 *     rowLabel?: string, rootClass?: string },
 * }} DesignSystemSettings
 */

/** The kit's defaults, under what a site writes. */
const DEFAULTS = {
  boards: { prefix: 'DS-', extension: '.dc.html', foundations: [], aliases: {} },
  guard: { ratchet: 'design-system-garde.json', inProgress: 'design-system-en-cours.json' },
  handValues: {
    baseline: 'tests/fixtures/ds-hand-values.json',
    styles: ['src/styles'],
    skippedStyles: [],
    screens: ['src/site', 'src/app', 'src/modules'],
  },
  // Share of a cell's pixels allowed to differ (anti-aliasing of two font files, sub-pixels).
  tolerance: 0.03,
}

/**
 * The settings with the kit's defaults, or null when the site has none (the tools are off).
 * @param {any} raw `designSystem` of site.config.json
 * @returns {DesignSystemSettings | null}
 */
export function settingsOf(raw) {
  if (!raw) return null
  return {
    ...raw,
    boards: { ...DEFAULTS.boards, ...raw.boards },
    guard: { ...DEFAULTS.guard, ...raw.guard },
    handValues: { ...DEFAULTS.handValues, ...raw.handValues },
    ...(raw.compare
      ? { compare: { tolerance: DEFAULTS.tolerance, ...raw.compare } }
      : { compare: undefined }),
  }
}

/** The settings of the site at `root`; null without them. */
export function readSettings(root = process.cwd()) {
  const file = join(root, 'site.config.json')
  if (!existsSync(file)) return null
  return settingsOf(JSON.parse(readFileSync(file, 'utf8')).designSystem)
}

/** The settings, or a clear stop: the tool was asked for on a site that has none. */
export function requireSettings(root = process.cwd()) {
  const settings = readSettings(root)
  if (!settings) {
    console.error(
      'Outils du design system éteints : site.config.json n’a pas de « designSystem » (voir DESIGN_SYSTEM.md, « Les outils du design system »).',
    )
    process.exit(2)
  }
  return settings
}

/**
 * The site's own module (`designSystem.module`): `canvas(root)` (the boards' folder, or undefined),
 * `design(root)` and `planches()` for the comparison. Absent: an empty one.
 * @param {string} root @param {DesignSystemSettings} settings
 * @returns {Promise<{ canvas?: (root: string) => string | undefined, design?: (root: string) => string | undefined,
 *   planches?: () => Promise<{ boards: Record<string, any[]>, masters?: Record<string, { width: number, cells: any[] }>, appOnly?: string[] }> }>}
 */
export async function siteModule(root, settings) {
  if (!settings.module) return {}
  return import(pathToFileURL(join(root, settings.module)).href)
}

/**
 * The tools the static group of `pnpm test` runs for this site (tests/run.mjs): the guard once its
 * ratchet is written, the ratchet of hand values once its baseline is. None without settings.
 * @param {string} root
 * @returns {{ nom: string, commande: string[] }[]}
 */
export function staticTools(root) {
  const settings = readSettings(root)
  if (!settings) return []
  return [
    ...(existsSync(join(root, settings.guard.ratchet))
      ? [
          {
            nom: 'Gardien des composants du design system',
            commande: ['scripts/design-system/garde.mjs'],
          },
        ]
      : []),
    ...(existsSync(join(root, settings.handValues.baseline))
      ? [
          {
            nom: 'Cliquet du design system (valeurs écrites à la main)',
            commande: ['scripts/design-system/hand-values.mjs'],
          },
        ]
      : []),
  ]
}
