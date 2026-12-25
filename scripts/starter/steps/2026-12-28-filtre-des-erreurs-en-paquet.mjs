// Refonte du kit, morceau K4c (spec 2026-12-23-refonte-du-kit du cadrage) : le filtre des erreurs
// quitte src/core/errors/scrub.ts pour packages/errors/src/scrub.ts, un paquet du kit que le site
// et ses clients lisent tous deux, comme packages/contract. La mise à jour retire l'ancien fichier
// et apporte le paquet ; cette étape fait suivre les imports du site qui lisaient l'ancien (`@/…`
// ou relatif, depuis src/ comme depuis un paquet du site), par le seul lecteur d'imports des étapes.
// Le cœur et les outils du kit arrivent déjà écrits. Rejouable.
import { followToPackage } from '../step-helpers.mjs'

export const why =
  'le filtre des erreurs passe dans un paquet du kit (packages/errors), lu par le site et ses clients ; les imports du site suivent'

export const OLD = 'src/core/errors/scrub'
export const NEW = 'packages/errors/src/scrub.ts'

export function run(site) {
  followToPackage(site, OLD, NEW)
}
