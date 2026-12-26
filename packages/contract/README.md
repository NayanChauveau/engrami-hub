# Le contrat entre le site et ses clients

Pièce du kit (`core`), pas du site : `perSite` de `starter.json` laisse `packages/**` au site, sauf
ce dossier (`!packages/contract/**`).

- `route({ method, path, input, output })` décrit une route une fois, en schémas Zod du JSON qui
  voyage (les dates en texte ISO).
- Le site y répond par `answerRoute(route, handler)` (`src/core/http/contract.ts`). Les gardes du
  module (maintenance, session, origine, droits, limites) passent d'abord, dans le gestionnaire ;
  l'entrée ne se lit qu'à sa demande, par `await input()` : lue et vérifiée une fois (413 trop
  grande, 400 `invalid_request` hors JSON, 400 `invalid_input` hors contrat, avec ses champs).
  Une requête d'une autre origine est donc refusée comme telle (403), jamais pour son corps. Une
  garde qui attrape toutes les erreurs laisse passer celles de `input()`. La sortie est typée et,
  hors production, vérifiée (500 `contract` sinon).
- Un client l'appelle par `callRoute(route, input, { baseURL, fetch, onDrift })`. Un statut hors
  2xx lève une `ContractError` qui porte le statut et le corps, pour les refus que l'écran dit.
  Une réponse 2xx hors contrat est signalée à `onDrift` (le suivi des erreurs), puis lève une
  `ContractError` qui porte ses écarts : le client la dit comme une connexion perdue, jamais il ne
  la passe à l'écran. Un champ que le site ajoute n'est pas un écart (les schémas le laissent de
  côté) : ce qui dérive manque d'un champ ou en change le type, et l'écran tomberait dessus.
- `queryKeyOf(route, input, params)` donne la clé de cache TanStack Query, la même des deux côtés :
  les segments du chemin, ses paramètres remplis, puis l'entrée (`['api', 'sales', '7', {}]`).
  `familyOf(path, params)` en donne le début (`['api', 'sales']`) : une écriture rafraîchit toute
  la famille par ce préfixe, `invalidateQueries({ queryKey: familyOf('/api/sales') })`.

Les routes d'un site s'écrivent dans son propre paquet partagé (par exemple
`packages/shared/src/contrat/<module>.ts`), jamais ici. Pas de `package.json` : le site lit ce
dossier sous `@packages/contract`, une app comme des sources ; Zod vient de la racine.
