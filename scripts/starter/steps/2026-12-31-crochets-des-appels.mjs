// Série 48 du kit : les deux crochets que lisent les appels du cœur et son suivi des erreurs
// (requestHeaders, onErrorReported) quittent mobile/src/site/hooks.ts pour mobile/src/site/calls.ts,
// une feuille que core/http et core/error-tracking importent sans cycle (hooks.ts importe les modules
// du site, qui appellent tous le site). Un site qui a l'app et pas encore calls.ts reçoit celui du kit
// (rien en plus) ; ses deux lignes par défaut partent de hooks.ts. Un crochet que le site a rempli
// reste où il est : la vérification des types le signale (AppHooks ne les a plus), à déplacer à la
// main. Rejouable.

export const why =
  'les crochets des appels (requestHeaders, onErrorReported) passent dans mobile/src/site/calls.ts, une feuille sans cycle'

export const HOOKS = 'mobile/src/site/hooks.ts'
export const CALLS = 'mobile/src/site/calls.ts'

export const DEFAULT_CALLS = `import type { CallHooks } from '@/core/app-site'

/**
 * What the site adds to every call of the core and to every tracked error
 * (mobile/src/core/app-site.ts): its own headers, what it does with the error's id. core/http and
 * core/error-tracking import this file: it imports nothing that imports them (keep it a leaf, or
 * the app loads in a cycle). Nothing yet: a new site fills them as it needs.
 */
export const callHooks: CallHooks = {
  requestHeaders: () => ({}),
  onErrorReported: () => undefined,
}
`

const DEFAULT_LINES = [
  /^[ \t]*requestHeaders: \(\) => \(\{\}\),\n/m,
  /^[ \t]*onErrorReported: \(\) => undefined,\n/m,
]

export function run(site) {
  const hooks = site.read(HOOKS)
  if (hooks === null) return
  if (!site.exists(CALLS)) site.write(CALLS, DEFAULT_CALLS)
  const left = DEFAULT_LINES.reduce((text, line) => text.replace(line, ''), hooks)
  if (left !== hooks) site.write(HOOKS, left)
}
