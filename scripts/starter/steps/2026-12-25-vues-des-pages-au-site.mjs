// Refonte du kit, morceau K6b (spec 2026-12-23-refonte-du-kit du cadrage, « K6, les pages du kit
// sans allure, page par page ») : les vues des pages de compte et de commande quittent le kit. Leur
// logique y reste (K6a : crochets et chargeurs de src/modules/<module>/ui). Chaque vue que le site
// a passe dans le dossier du site de son module, src/modules/<module>/site/ (perSite, retiré avec
// son module) ; ses imports, et ceux de tout fichier du site qui la lit, suivent. Rien ne change à
// l'écran. Rejouable : une vue déjà déplacée est laissée.

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { MANIFESTS, rewriteImports } from '../step-helpers.mjs'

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
  'les vues des pages de compte et de commande passent au site (src/modules/<module>/site/), leurs imports suivent'

export const VIEWS = {
  accounts: [
    'SignInPage',
    'SignInForm',
    'CodeSignIn',
    'AccountPage',
    'AccountView',
    'AccountSessions',
    'AccountDeletion',
    'DeletedPage',
    'framed',
  ],
  orders: ['OrderStatus', 'OrderAccess'],
}

// The sources, and the site's JSON lists that name files (dead-code.json, the design system's
// ratchets under tests/fixtures/).
const SOURCE = /\.(?:[cm]?[jt]sx?|json)$/
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Each moved view: its module, its name, its old and new paths (without extension). */
const moves = Object.entries(VIEWS).flatMap(([module, names]) =>
  names.map((name) => ({
    module,
    name,
    from: `src/modules/${module}/ui/${name}`,
    to: `src/modules/${module}/site/${name}`,
  })),
)

/**
 * `text` with each moved view's old address replaced by the new one. In code (`json` false), only
 * in a real import (`../step-helpers.mjs`), by `@/…` or a relative path that ends with it
 * (`../src/modules/accounts/ui/SignInPage`); a string that only names the file, or an import
 * written in a string (a test's fixture), is left. In a JSON list, any quoted name of the file
 * (`"src/modules/accounts/ui/AccountPage.tsx › default"`).
 */
export function withMovedImports(text, json = false) {
  if (!json)
    return rewriteImports(text, (specifier) => {
      for (const { from, to } of moves) {
        const old = new RegExp(`^(.*?)${escape(from.replace(/^src\//, ''))}((?:\\.tsx)?)$`).exec(
          specifier,
        )
        if (old) return `${old[1]}${to.replace(/^src\//, '')}${old[2]}`
      }
      return specifier
    })
  let result = text
  for (const { from, to } of moves)
    result = result.replace(
      new RegExp(
        `(['"][^'"\\n]*?)${escape(from.replace(/^src\//, ''))}(?=(?:\\.tsx)?(?:['"]|\\s))`,
        'g',
      ),
      (_, before) => `${before}${to.replace(/^src\//, '')}`,
    )
  return result
}

/**
 * Inside a moved view: a sibling import (`./x`) that stayed in ui/ now goes there (`../ui/x`);
 * one that moved with it keeps `./x`. Imports leaving the folder (`../messages`) are unchanged:
 * ui/ and site/ sit side by side.
 */
export function withSiblingImports(text, module) {
  const moved = new Set(VIEWS[module])
  return rewriteImports(text, (specifier) => {
    const sibling = /^\.\/([\w-]+)$/.exec(specifier)
    return sibling && !moved.has(sibling[1]) ? `../ui/${sibling[1]}` : specifier
  })
}

export function run(site) {
  for (const { module, from, to } of moves) {
    const old = `${from}.tsx`
    if (!site.exists(old)) continue
    site.write(`${to}.tsx`, withSiblingImports(site.read(old) ?? '', module))
    site.remove(old)
  }
  for (const path of filesOf(site)) {
    // The kit's own tools (this step among them) are the kit's: an update brings them, never a step.
    // Nor the manifests: their handedOver keys name each view at its old place on purpose.
    if (!SOURCE.test(path) || path.startsWith('scripts/') || MANIFESTS.includes(path)) continue
    const text = site.read(path)
    if (text === null) continue
    const next = withMovedImports(text, path.endsWith('.json'))
    if (next !== text) site.write(path, next)
  }
}
