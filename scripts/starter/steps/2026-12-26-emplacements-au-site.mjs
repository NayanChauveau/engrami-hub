// Refonte du kit, morceau K6b-2 (spec 2026-12-23-refonte-du-kit du cadrage, « K6, les pages du kit
// sans allure, page par page ») : les vues par défaut des emplacements des pages de compte et de
// l'accès à la pré-prod quittent le kit. Leur contrat (les types que reçoit l'emplacement) reste au
// cœur, dans src/core/slots/<emplacement>.ts, sans composant. Un site qui n'a pas son emplacement
// reçoit la vue par défaut comme le sien (src/site/slots/<emplacement>.tsx) ; un site qui l'a
// déjà garde l'ancienne vue dans src/site/slots/defaults/ pour ses tests, qui l'importent comme un
// composant (tests/accounts.ui.test.tsx). Rien ne change à l'écran. Rejouable.

import { rewriteImports } from '../step-helpers.mjs'

export const why =
  'les vues par défaut des emplacements (cadre du compte, sections, blocages, accès à la pré-prod) passent au site'

export const SLOTS = ['AccountFrame', 'AccountSections', 'DeletionBlockers', 'StageAccessPage']

const SOURCE = /\.(?:[cm]?[jt]sx?)$/
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * In `text`, a real import (`../step-helpers.mjs`) that takes the slot's component (not only its
 * types) from the core's old default now takes it from `to` (a path from the site's root, without
 * extension), written the way the import was: `@/…`, or relative from `from` (the importing file).
 */
export function withMovedDefault(text, slot, from, to) {
  const old = new RegExp(`core/slots/${escape(slot)}$`)
  return rewriteImports(text, (specifier, statement) => {
    const names = /^import\s*\{([^}]*)\}\s*from$/.exec(statement)?.[1]
    if (names === undefined || !old.test(specifier)) return specifier
    const takesComponent = names
      .split(',')
      .map((name) => name.trim())
      .some((name) => new RegExp(`^${escape(slot)}\\b`).test(name))
    if (!takesComponent) return specifier
    return specifier.startsWith('@/') ? `@/${to.replace(/^src\//, '')}` : relativeTo(from, to)
  })
}

/** The relative specifier from the file `from` to the module `to` (both from the site's root). */
function relativeTo(from, to) {
  const up = from.split('/').slice(0, -1)
  const down = to.split('/')
  let common = 0
  while (common < up.length && up[common] === down[common]) common++
  const path = [...up.slice(common).map(() => '..'), ...down.slice(common)].join('/')
  return path.startsWith('.') ? path : `./${path}`
}

/**
 * Where the slot's old default goes, or is already: the site's slot when it has none, aside for its
 * tests when it has one; already there when the update itself put it (K2h). Null: nothing to do.
 */
function destinationOf(site, slot) {
  const own = site.exists(`src/site/slots/${slot}.tsx`)
  if (site.exists(`src/core/slots/${slot}.tsx`))
    return own ? `src/site/slots/defaults/${slot}` : `src/site/slots/${slot}`
  if (!own) return null
  return site.exists(`src/site/slots/defaults/${slot}.tsx`)
    ? `src/site/slots/defaults/${slot}`
    : `src/site/slots/${slot}`
}

/** Rewrites the imports of the slot's component toward `to`; whether a site file still imports it. */
function followImports(site, slot, to) {
  let used = false
  for (const path of site.files()) {
    if (!SOURCE.test(path) || path.startsWith('src/core/') || path.startsWith('scripts/')) continue
    const text = site.read(path)
    if (text === null) continue
    const next = withMovedDefault(text, slot, path, to)
    if (next !== text) site.write(path, next)
    used ||= path !== `${to}.tsx` && next.includes(to.replace(/^src\//, ''))
  }
  return used
}

export function run(site) {
  for (const slot of SLOTS) {
    const to = destinationOf(site, slot)
    if (to === null) continue
    if (site.exists(`src/core/slots/${slot}.tsx`))
      site.move(`src/core/slots/${slot}.tsx`, `${to}.tsx`)
    const used = followImports(site, slot, to)
    // An old default kept aside that nothing of the site imports (a slot the site draws itself,
    // without a test of the default) goes: dead code otherwise.
    if (to.includes('/defaults/') && !used) site.remove(`${to}.tsx`)
  }
}
