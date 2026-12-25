// Refonte du kit, morceau K4d (spec 2026-12-23-refonte-du-kit du cadrage, « les petites briques
// pures de packages/shared ») : la pseudo-langue quitte src/core/i18n/pseudo.ts pour
// packages/i18n/src/pseudo.ts, un paquet du kit que le site (ses textes, textes()) et ses clients
// (une app) lisent tous deux, sans la recopier. La mise à jour retire l'ancien fichier et apporte le
// paquet ; cette étape fait suivre les imports du site qui lisaient l'ancien, par le seul lecteur
// d'imports des étapes. Rejouable.
import { followToPackage } from '../step-helpers.mjs'

export const why =
  'la pseudo-langue passe dans un paquet du kit (packages/i18n), lu par le site et ses clients ; les imports du site suivent'

export const OLD = 'src/core/i18n/pseudo'
export const NEW = 'packages/i18n/src/pseudo.ts'

export function run(site) {
  followToPackage(site, OLD, NEW)
}
