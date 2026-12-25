// Refonte du kit, morceau K6c-1 (spec 2026-12-23-refonte-du-kit du cadrage, « K6, les pages du kit
// sans allure, page par page ») : les composants d'interface qui restaient au kit (bouton, champ,
// notice, alerte, étiquette, séparateur, zone de texte, groupe de champ, liste à suggestions et leur
// utilitaire cn) passent au site, dans src/site/ui/primitives/ (à part des composants du design
// system d'un site, src/site/ui/, sans collision de casse : Button.tsx et button.tsx). Le champ
// d'adresse du module addresses passe dans son dossier du site. Les imports suivent ; un composant
// que rien du site n'importe part. Rien ne change à l'écran. Rejouable.
import { moveAndFollow, pruneUnused } from '../step-helpers.mjs'

export const why =
  'les composants d’interface restants passent au site (src/site/ui/primitives/), leurs imports suivent'

const PRIMITIVES = [
  'alert.tsx',
  'button.tsx',
  'combobox.tsx',
  'field.tsx',
  'input.tsx',
  'input-group.tsx',
  'label.tsx',
  'separator.tsx',
  'textarea.tsx',
  'utils.ts',
  'feedback/Notice.tsx',
  'forms/TextField.tsx',
]
export const MOVES = [
  ...PRIMITIVES.map((file) => ({
    from: `src/core/ui/${file}`,
    to: `src/site/ui/primitives/${file}`,
  })),
  {
    from: 'src/modules/addresses/ui/AddressField.tsx',
    to: 'src/modules/addresses/site/AddressField.tsx',
  },
]

export function run(site) {
  moveAndFollow(site, MOVES)
  pruneUnused(
    site,
    MOVES.filter(({ to }) => to.startsWith('src/site/ui/primitives/')).map(({ to }) => to),
  )
}
