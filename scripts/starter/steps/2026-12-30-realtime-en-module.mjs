// Refonte du kit, morceau K8 (spec 2026-12-23-refonte-du-kit du cadrage) : le direct quitte le cœur
// et devient le module realtime (src/modules/realtime, brique « realtime »). L'update a déjà rangé
// les quatre fichiers du cœur à leur nouvelle place (handedOver de starter.json). Ici : les imports
// du site suivent ; un site qui se sert du direct (un fichier à lui l'importe) coche la brique,
// reçoit le manifeste du module et l'inscrit dans son registre ; un site dont rien n'importe le
// direct (deploy.realtime ou non) perd ses fichiers, ses tests et sa ligne du registre. Rejouable.

import { posix } from 'node:path'

import { importsOf, moveAndFollow } from '../step-helpers.mjs'

export const why =
  'le direct devient le module realtime : les imports suivent, et un site qui s’en sert coche la brique et inscrit le module'

const NAMES = ['channel', 'config', 'publisher', 'token']
const MOVES = NAMES.map((name) => ({
  from: `src/core/realtime/${name}.ts`,
  to: `src/modules/realtime/${name}.ts`,
}))
const TESTS = ['tests/realtime.test.ts', 'tests/test_realtime.py']
const MODULE = 'src/modules/realtime/module.ts'
const REGISTRY = 'src/modules/index.ts'

/** The module's manifest, as the starter has it at this version. */
export const MANIFEST = `import type { SiteModule } from '@/core/modules/types'

/**
 * Live updates (K8, refonte du kit): the realtime server's tokens, channels and publisher, for a
 * site that turns \`deploy.realtime\` on (README.md). No collection: the server keeps nothing, the
 * web publishes identifiers and the app reads again through the API.
 */
export const realtimeModule: SiteModule = {
  name: 'realtime',
  dependsOn: [],
  files: ['tests/realtime.test.ts', 'tests/test_realtime.py'],
}
`

const readJson = (site, path) => {
  const text = site.read(path)
  if (text === null) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** The site's .starter.json with the brick « realtime », once. */
function tickPiece(site) {
  const record = readJson(site, '.starter.json')
  if (!record || !Array.isArray(record.pieces) || record.pieces.includes('realtime')) return
  record.pieces.push('realtime')
  site.write('.starter.json', `${JSON.stringify(record, null, 2)}\n`)
}

/** The module in the site's registry (src/modules/index.ts): its import, then its line, once. */
export function registered(text) {
  if (text.includes('realtimeModule')) return text
  const lines = text.split('\n')
  const lastImport = lines.findLastIndex((line) => /^import .* from '.+'$/.test(line))
  lines.splice(lastImport + 1, 0, "import { realtimeModule } from './realtime/module'")
  const joined = lines.join('\n')
  const end = joined.lastIndexOf('\n]')
  if (end < 0) return joined
  return `${joined.slice(0, end)}\n  realtimeModule,${joined.slice(end)}`
}

/** The module out of the site's registry: its import and its line, when they are there. */
export function unregistered(text) {
  return text
    .split('\n')
    .filter(
      (line) =>
        line !== "import { realtimeModule } from './realtime/module'" &&
        line.trim() !== 'realtimeModule,',
    )
    .join('\n')
}

/**
 * Whether a file of the site, outside the module and its tests, imports the live updates: a real
 * import only (importsOf), never a path cited in a string or a comment, such as this step's own
 * test and its fixtures, which travel with the update tool (série 22, 26 December 2026).
 */
function importedBySite(site) {
  const own = new Set([...MOVES.map(({ to }) => to), ...TESTS, MODULE, REGISTRY])
  const realtime = /(?:^|\/)(?:modules|core)\/realtime(?:\/|$)/
  // A relative specifier is read from its file (`../realtime/server` in src/modules/messages).
  const target = (path, specifier) =>
    specifier.startsWith('.') ? posix.join(posix.dirname(path), specifier) : specifier
  return site
    .files()
    .filter((path) => /\.(?:[cm]?[jt]sx?)$/.test(path) && !own.has(path))
    .some((path) =>
      importsOf(site.read(path) ?? '').some(({ specifier }) =>
        realtime.test(target(path, specifier)),
      ),
    )
}

export function run(site) {
  if (site.exists('src/core/realtime/README.md') && !site.exists('src/modules/realtime/README.md'))
    site.move('src/core/realtime/README.md', 'src/modules/realtime/README.md')
  moveAndFollow(site, MOVES)
  const registry = site.read(REGISTRY)
  // Nothing of the site imports it (deploy.realtime on or not): the files, the tests and the
  // registry line go, no brick ticked (seen at a site going up to prochaine, 25 December 2026).
  if (!importedBySite(site)) {
    for (const path of [
      ...MOVES.map(({ to }) => to),
      ...TESTS,
      MODULE,
      'src/modules/realtime/README.md',
    ])
      site.remove(path)
    if (registry !== null) {
      const next = unregistered(registry)
      if (next !== registry) site.write(REGISTRY, next)
    }
    return
  }
  tickPiece(site)
  if (!site.exists(MODULE)) site.write(MODULE, MANIFEST)
  if (registry !== null) {
    const next = registered(registry)
    if (next !== registry) site.write(REGISTRY, next)
  }
}
