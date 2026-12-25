# Le filtre des erreurs, pour le site et ses clients

Pièce du kit (`core`), pas du site : `perSite` de `starter.json` laisse `packages/**` au site, sauf
ce dossier (`!packages/errors/**`).

- `scrubEvent(event, privatePath?)` et `scrubBreadcrumb(crumb, privatePath?)` nettoient un
  événement ou une miette avant l'envoi au suivi des erreurs (Sentry `beforeSend` /
  `beforeBreadcrumb`) ; `scrubText`, `scrubValue` et `scrubAddress` en sont les morceaux.
- `privatePath` masque les segments secrets d'une page privée. Le site passe la sienne
  (`src/core/errors/tracking.ts`, d'après la liste unique de `src/core/http/analytics.ts`) ; une
  app, qui n'a pas de page privée, n'en passe pas : seuls les segments qui ressemblent à un jeton
  sont masqués.

Pas de `package.json` ni d'import : le site lit ce dossier sous `@packages/errors`, une app comme
des sources (par exemple depuis son paquet partagé), sans en garder de copie.
