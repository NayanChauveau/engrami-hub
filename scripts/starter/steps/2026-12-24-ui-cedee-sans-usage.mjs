// Refonte du kit, morceau K7a (spec 2026-12-23-refonte-du-kit du cadrage) : cinq composants
// d'interface du kit, qu'aucune page du kit n'utilise, sont cédés aux sites (handedOver de
// starter.json). Chaque site garde ceux qu'il importe, devenus ses fichiers ; ceux qu'il n'importe
// pas partent, avec les tests du kit qui ne testaient qu'eux. Rejouable : un fichier absent est
// laissé.

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

/**
 * The site's files: `site.files()`, or git's own list when an older update tool plays this step
 * (its site has no `files`: the first update of a site whose tool predates it, 23 December 2026).
 */
const filesOf = (site) =>
  typeof site.files === 'function'
    ? site.files()
    : spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
        encoding: 'utf8',
      })
        .stdout.split('\0')
        .filter((path) => path && existsSync(path))

export const why =
  'les composants cédés que le site n’importe pas partent (card, checkbox, dialog, native-select, select)'

const COMPONENTS = ['card', 'checkbox', 'dialog', 'native-select', 'select'].map(
  (name) => `src/core/ui/${name}.tsx`,
)
const TESTS = ['tests/checkbox-select.ui.test.tsx', 'tests/dialog.ui.test.tsx']
const SOURCE = /\.(?:[cm]?[jt]sx?)$/

/** The specifier ending of a component, as any import writes it (`@/core/ui/card`, `../src/core/ui/card`). */
const specifier = (path) => path.replace(/^src\//, '').replace(/\.tsx$/, '')
const imports = (text, path) =>
  new RegExp(`['"][^'"]*${specifier(path).replaceAll('/', '\\/')}(?:\\.tsx)?['"]`).test(text)

export function run(site) {
  const ceded = new Set([...COMPONENTS, ...TESTS])
  const sources = filesOf(site)
    .filter((path) => SOURCE.test(path) && !ceded.has(path))
    .map((path) => site.read(path) ?? '')
  const unused = COMPONENTS.filter(
    (path) => site.exists(path) && !sources.some((text) => imports(text, path)),
  )
  for (const path of unused) site.remove(path)
  // A test of the kit goes when one of the components it tests is gone.
  for (const test of TESTS) {
    const text = site.read(test)
    if (text !== null && COMPONENTS.some((path) => !site.exists(path) && imports(text, path)))
      site.remove(test)
  }
}
