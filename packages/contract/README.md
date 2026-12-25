# Le contrat entre le site et ses clients

Pièce du kit (`core`), pas du site : `perSite` de `starter.json` laisse `packages/**` au site, sauf
ce dossier (`!packages/contract/**`).

- `route({ method, path, input, output })` décrit une route une fois, en schémas Zod du JSON qui
  voyage (les dates en texte ISO).
- Le site y répond par `answerRoute(route, handler)` (`src/core/http/contract.ts`) : l'entrée est
  lue et vérifiée (400 `invalid_input` sinon), la sortie est typée et, hors production, vérifiée
  (500 `contract` sinon).
- Un client l'appelle par `callRoute(route, input, { baseURL, fetch, strict, onDrift })` : la
  réponse 2xx est vérifiée ; `strict` (développement, tests) lève, sinon l'écart part à `onDrift`
  et la réponse passe telle quelle. `queryKeyOf(route, input, params)` donne la clé de cache
  TanStack Query, la même des deux côtés.

Les routes d'un site s'écrivent dans son propre paquet partagé (par exemple
`packages/shared/src/contrat/<module>.ts`), jamais ici. Pas de `package.json` : le site lit ce
dossier sous `@packages/contract`, une app comme des sources ; Zod vient de la racine.
