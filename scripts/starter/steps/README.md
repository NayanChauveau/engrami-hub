# Étapes de migration du kit

Un fichier `<AAAA-MM-JJ-nom>.mjs` par changement du kit qui demande plus qu'une copie de fichiers.
Il exporte `why` et `run(site)`. Mode d'emploi : `STARTER.md`, « Mettre à jour un site depuis le
starter ».

- `2026-12-24-ui-cedee-sans-usage` (K7a) : `card`, `checkbox`, `dialog`, `native-select` et `select`, cédés
  aux sites ; chaque site garde ceux qu'il importe, les autres partent avec leurs tests.
- `2026-12-25-vues-des-pages-au-site` (K6b) : les vues des pages de compte et de commande passent dans
  `src/modules/<module>/site/`, leurs imports suivent.
- `2026-12-25-exception-contrat` (K2e) : le `starter.json` propre d'un site reçoit
  `!packages/contract/**`.
- `2026-12-26-emplacements-au-site` (K6b-2) : les vues par défaut des emplacements de compte et de
  pré-prod passent au site ; leur contrat reste au cœur, `src/core/slots/<emplacement>.ts`.
- `2026-12-27-primitives-au-site` (K6c-1) : les composants d'interface restants passent dans
  `src/site/ui/primitives/`, leurs imports suivent ; un composant que rien du site n'importe part.

Une étape qui réécrit des imports passe par `../step-helpers.mjs` (`rewriteImports`, `moveAndFollow`),
le seul lecteur d'imports des étapes : il ne touche que les vrais imports, jamais une chaîne qui
cite un chemin, un import écrit dans une chaîne (la donnée d'un test) ni un commentaire. La mise à
jour pose la copie de la version cible à côté des étapes qu'elle joue.
- `2026-12-28-filtre-des-erreurs-en-paquet` (K4c) : le filtre des erreurs passe dans
  `packages/errors/src/scrub.ts`, un paquet du kit lu par le site et ses clients ; les imports du site
  suivent.
- `2026-12-29-pseudo-langue-en-paquet` (K4d) : la pseudo-langue passe dans
  `packages/i18n/src/pseudo.ts`, un paquet du kit lu par le site et ses clients ; les imports du site
  suivent.

Une étape qui fait d'un fichier du cœur un paquet du kit passe par `followToPackage` (même aide).
- `2026-12-30-realtime-en-module` (K8) : le direct quitte le cœur pour le module `realtime` (brique
  « realtime ») ; les imports du site suivent ; un site qui s'en sert (`deploy.realtime`, ou un import)
  coche la brique, reçoit le manifeste et inscrit le module ; un autre perd les fichiers et leurs tests.
