/**
 * The catalogue of the checks (repasse des outils d'un site, morceau 2, 14 December 2026, doc 53
 * of its cadrage: « une seule définition de chaque contrôle »). One entry per quality tool, read by
 * everything that runs it: `pnpm audits` on the whole repository (scope `depot`), a site's pre-lot
 * on what its branch adds (scope `branche`, `--depuis main`). Before, the six tools the two share
 * were written twice, in two lists that did not know each other, and only the audits knew which
 * files each tool reads.
 *
 * An entry:
 *   id        the tool's short name: its script is scripts/qualite/<id>.mjs, its measure <id>.json
 *   nom       what the report and the pre-lot say, per scope (a scope without a name: not run there)
 *   entrees   the files the tool reads (git paths): a result measured on the same files is still
 *             true. Absent: the tool reads everything (gitleaks the history, the counter the skills)
 *   kit       the branch's check reads the kit's own ratchet (--kit <the kit's clone>)
 *
 * The tools with a script of their own elsewhere (Trivy, knip) and the site's own steps
 * (audits.site.json) keep their place in the audits for now; the static group keeps its single
 * definition in tests/run.mjs and tests/site-suite.mjs, run by the pre-lot and the CI alike.
 */

const code = /\.(ts|tsx|js|jsx|mjs|cjs)$/

/**
 * @typedef {{ id: string, nom: { depot?: string, branche?: string }, entrees?: RegExp, kit?: boolean }} Controle
 * @type {Controle[]}
 */
export const CONTROLES = [
  {
    id: 'secrets',
    nom: {
      depot: 'Secrets dans l’historique git (gitleaks)',
      branche: 'secrets des commits de la branche (gitleaks)',
    },
  },
  {
    id: 'dependances',
    nom: {
      depot: 'Failles des dépendances (osv-scanner)',
      branche: 'failles apportées par les dépendances (osv-scanner)',
    },
    entrees: /(^|\/)(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/,
  },
  {
    id: 'semgrep',
    nom: {
      depot: 'Règles de sécurité (semgrep)',
      branche: 'règles de sécurité sur le code changé (semgrep)',
    },
    entrees: /\.(ts|tsx|js|jsx|mjs|cjs|ya?ml|json)$|(^|\/)Dockerfile/,
  },
  {
    id: 'migrations',
    nom: {
      depot: 'Migrations dangereuses (squawk)',
      branche: 'nouvelles migrations dangereuses (squawk)',
    },
    entrees: /(^|\/)migrations\//,
  },
  {
    id: 'copies',
    nom: { depot: 'Code copié (jscpd)', branche: 'code copié nouveau (jscpd)' },
    entrees: code,
    kit: true,
  },
  {
    id: 'complexite',
    nom: {
      depot: 'Complexité des fonctions',
      branche: 'fonctions plus complexes qu’avant (complexité)',
    },
    entrees: code,
    kit: true,
  },
  { id: 'acces', nom: { depot: 'Routes et collections, contrôle d’accès' }, entrees: code },
  { id: 'inventaire', nom: { depot: 'Outils du dépôt : compte et appels' } },
  {
    id: 'index-base',
    nom: { depot: 'Champs filtrés sans index (schéma et migrations)' },
    entrees: code,
  },
  {
    id: 'conservation',
    nom: { depot: 'Tables sans purge ni conservation déclarée' },
    entrees: code,
  },
  {
    id: 'images',
    nom: { depot: 'Images sans srcset ni format moderne' },
    entrees: /^(src|public|mobile)\//,
  },
  { id: 'zap', nom: { depot: 'En-têtes, CSP et cookies (ZAP passif)' } },
]

/** The script of a tool of the catalogue, from the repository's root. @param {string} id */
export const script = (id) => `scripts/qualite/${id}.mjs`

/**
 * The checks of a scope, in the catalogue's order.
 * @param {'depot' | 'branche'} scope
 * @returns {Controle[]}
 */
export const inScope = (scope) => CONTROLES.filter((controle) => controle.nom[scope])

/**
 * The pre-lot's checks of what a branch adds (scope `branche`): each tool `--depuis main`, the
 * kit's clone named `<kit>` for the tools that read its ratchet, skipped until the site has the
 * script (`file`).
 * @returns {{ name: string, command: string[], file: string }[]}
 */
export const branchChecks = () =>
  inScope('branche').map((controle) => ({
    name: /** @type {string} */ (controle.nom.branche),
    command: [
      'node',
      script(controle.id),
      '--depuis',
      'main',
      ...(controle.kit ? ['--kit', '<kit>'] : []),
    ],
    file: script(controle.id),
  }))
