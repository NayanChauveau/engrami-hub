# La pseudo-langue, pour le site et ses clients

Pièce du kit (`core`), pas du site : `perSite` de `starter.json` laisse `packages/**` au site, sauf
ce dossier (`!packages/i18n/**`).

- `pseudoText(text, kept?)` écrit un texte dans la pseudo-langue : accentué, environ 40 % plus long,
  entre crochets (« Vendre » → « [Ṽėńḓŕė ~~~] »). Un texte resté en clair dans le code, une boîte trop
  étroite ou un texte coupé se voient d'un coup d'œil.
- `pseudoTexts(tree)` fait de même pour tout un arbre de textes ; `hasPlainLetters(text)` dit s'il
  reste des lettres en clair.
- `lastUsedText(date, now, locale)` (`relative-time.ts`) dit quand une chose a servi la dernière
  fois : « Aujourd’hui », « Il y a 3 jours », « Il y a 2 semaines », puis les mois et les années.
  Une seule version pour le site (Mon compte, « Sessions ouvertes ») et l'app (Appareils).
- Le site l'allume pour ses tests (`textes()`, `src/core/i18n/textes.ts`, avec
  `NEXT_PUBLIC_PSEUDO_LANGUE=1`), jamais en production ; une app de même pour ses écrans.

Pas de `package.json` ni d'import : le site lit ce dossier sous `@packages/i18n`, une app comme des
sources (par exemple depuis son paquet partagé), sans en garder de copie.
