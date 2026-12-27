# Design system

Le site public utilise **shadcn/ui**, Tailwind CSS 4 et React 19, avec le preset
`radix-nova` et les primitives Radix. Les composants sont copiés depuis le registre
avec la CLI officielle, puis versionnés dans le projet. Ils restent adaptables et
soumis aux mêmes règles TypeScript/ESLint que le reste du code.

## Organisation

```text
components.json                  configuration du registre et des chemins
src/styles/
  globals.css                    point d’entrée, imports et sources Tailwind
  theme.css                      tokens sémantiques et correspondances Tailwind
  base.css                       styles HTML de base, focus et mouvement réduit
  site.css                       cadre des pages (en-tête, menus, pied), pages légales,
                                 états (404, erreur, maintenance), pages du guide
src/site/                        cadre commun (SiteChrome, PublicShell), accueil, guide
src/core/ui/                     primitives shadcn, sans logique métier (socle)
  utils.ts                       point d’entrée partagé de cn
  forms/TextField.tsx            label, champ, aide et erreur accessibles
  feedback/Notice.tsx            information ou erreur, rôles status/alert
src/core/admin/components/       extensions du thème natif Payload (socle)
src/modules/<module>/ui/         interface d’un module (commande, adresses…)
src/modules/<module>/admin/      composants d’administration d’un module
```

Les styles publics sont importés uniquement dans le layout public localisé.
L’admin Payload conserve son thème et ses contrôles natifs ; ses styles ne sont
pas remplacés par le reset ou les tokens du site public.

## Ajouter un composant : toujours par la CLI

Installation effectuée pour cette passe :

```sh
pnpm dlx shadcn@latest init --preset nova --base radix --yes --no-monorepo --no-reinstall --no-rtl
pnpm exec shadcn add button input label native-select field alert card --yes
```

Le registre a aussi installé `separator`, dépendance de `field`. La CLI est
maintenant verrouillée à `4.22.1`, dans les dépendances de développement.
Pour les prochains composants :

```sh
pnpm ui:add button
pnpm ui:add dialog
pnpm ui:add select
```

Installer seulement les composants nécessaires. Si le fichier existe déjà,
examiner les modifications proposées ; ne pas utiliser `--overwrite` sans revue.
Ne pas recréer à la main une copie d’un composant disponible dans le registre.
Conserver le diff et les adaptations locales lors d’une mise à jour.

Les sources téléchargées ont reçu les corrections demandées par notre lint strict
(imports de types et égalité stricte), utilisent `@/lib/utils` pour `cn`, et des
hauteurs adaptées aux formulaires : Input/SelectTrigger 44 px, Button 40 px par défaut
et 44 px en `lg`. Leurs variantes restent définies dans leurs recettes `cva`.

## Tokens et styles

Les couleurs se définissent dans `theme.css`, avec des rôles : `background`,
`foreground`, `card`, `primary`, `secondary`, `muted`, `accent`, `destructive`,
`border`, `border-strong`, `input`, `ring`, `selection`.

### La palette Engrami

| Rôle | Clair | Sombre | Usage |
| --- | --- | --- | --- |
| `background` | `#fbfaff` | `#0f0e1a` | fond des pages, légèrement teinté de violet |
| `card` | `#ffffff` | `#17162a` | cartes |
| `primary` | `#4f46e5` | `#5c5ff0` | remplissage des boutons (texte blanc) |
| `brand` | `#4f46e5` | `#a5b4fc` | l’accent indigo utilisé comme texte (liens, pastille « Publié ») |
| `ring` | `#4f46e5` | `#6366f1` | anneau de focus |
| `gradient-from` → `gradient-to` | `#4f46e5` → `#db2777` | `#818cf8` → `#f472b6` | mot clé du titre de l’accueil (`.text-gradient`) |
| `shadow-card` | ombre douce | bordure fine (`0 0 0 1px`) | relief des cartes |
| `code`, `code-foreground` | sombre | sombre | extrait de workflow de l’accueil, sombre dans les deux thèmes |
| `initial-1` … `initial-8`, `initial-foreground` | | | pastille d’initiale d’un deck sans icône (blanc sur 8 couleurs) |

L’accent de la spécification est `#6366f1` en sombre : le blanc n’y atteint que
4,47:1, d’où un `primary` sombre légèrement plus profond (`#5c5ff0`) ; `#6366f1`
reste l’anneau de focus. Les contrôles et les cartes ont un rayon de 14 px
(`--radius: 0.875rem`, `rounded-lg`) : voir « La règle du design » plus bas.
La police est la pile système (`ui-sans-serif, system-ui, …`) :
aucune police n’est chargée. `tests/theme-contrast.test.ts` épingle ces valeurs et
vérifie chaque paire texte/fond (AA) et chaque bordure ou focus (3:1) dans les
deux thèmes.

### Les composants du hub

- **Cadre** (`src/site/SiteChrome.tsx`) : `SiteFrame` (lien d’évitement, en-tête,
  `<main>`, pied), `SiteHeader` (« ● Engrami », Catalogue, Publier un deck, Guide,
  FR · EN, `ThemeToggle`, Connexion ou le menu du compte ; sous 768 px, le menu
  mobile) et `SiteFooter`. `src/site/HeaderMenus.tsx` : `AccountMenu`, `MobileMenu`,
  `SignOutButton` (composants client). `src/site/PublicShell.tsx` lit le visiteur sur
  le serveur et dessine le cadre ; `shellPage` enveloppe les pages des modules.
- **Decks** (`src/modules/decks/ui/components/`) : `DeckIcon` (icône de l’édition ou
  initiale sur une couleur stable tirée de l’identifiant), `DeckCard` (carte du
  catalogue et de l’accueil, un seul lien étiré sur toute la carte), `StatusBadge`
  (pastilles « En attente de validation », « Publié », « Masqué »), `CopyField` (valeur en lecture seule
  et bouton Copier), `Section` (carte titrée de l’espace auteur). Pages : `CatalogueView`,
  `DeckView` et `PreviewCarousel` (aperçu en cadres isolés), `AuthorShell` (barre
  latérale de l’espace auteur, onglets sous 768 px).
- **Comptes** : `AccountCard` (`src/modules/accounts/ui/`), la carte centrée des pages
  de connexion et de suppression.
- **Guide** (`src/site/guide/`) : `GuidePage` (sommaire, page), `GuideCopy` (bouton
  Copier des blocs de code), styles `.guide-prose` dans `site.css`.

### La règle du design

Une seule allure pour tout le site, du cadre aux pages des modules :

- **Un seul bouton** : le `Button` du kit (`@/site/ui/primitives/button`), ou
  `buttonVariants` sur un lien, toujours fusionné avec `cn` (`@ds/primitives/utils`)
  pour qu’une classe ajoutée remplace celle de la recette au lieu de s’y ajouter.
  Seuls les contrôles du cadre (`.header-button`, `.theme-toggle`, `.account-button`,
  `.menu-button` de l’en-tête) et le lien de la page 404 du kit (`.state-screen
  .text-link`) sont dessinés dans `site.css`, avec les mêmes mesures : 44 px,
  `--radius`, l’anneau de focus.
- **Des coins arrondis, pas de pilule** : `rounded-lg` (`--radius`, 14 px) pour les
  contrôles et les cartes ; `rounded-label` (`--label-radius`, 6 px) pour les petites
  étiquettes (tags, badges, numéros d’étape, code en ligne). Un élément posé dans un
  menu à marge intérieure prend `--inset-radius`, concentrique au menu.
- **44 px** de haut pour chaque contrôle qu’on touche (`size="lg"` sur `Button`,
  `--control` en CSS) ; 32 px (`--control-sm`) seulement pour un petit contrôle
  posé dans un bloc, comme le bouton Copier du guide.
- **Un seul repère de focus**, l’anneau du kit :
  `outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50`,
  et en CSS `box-shadow: 0 0 0 3px color-mix(in oklch, var(--ring) 50%, transparent)`.
  `base.css` garde un contour (`--focus-width`, `--focus-offset`) pour tout ce qui
  n’a pas d’anneau.
- **Des ombres sur les cartes seulement** (`--shadow-card`) : ni sur les boutons,
  ni sur les champs, ni sur les étiquettes.

### Les jetons du site

Aucune mesure n’est écrite à la main : `site.css`, `base.css` et les écrans
(`src/site`, `src/app`, les couches `ui/` et `site/` des modules) prennent leurs
tailles dans les échelles de `theme.css` (`:root`), jamais en px, rem ou em.

| Famille | Jetons | Valeurs |
| --- | --- | --- |
| Espacement | `--space-px`, `--space-0-5` … `--space-24` | `--space-N` vaut N × 4 px (pas de Tailwind) |
| Texte | `--type-micro`, `--type-caption`, `--type-small`, `--type-ui`, `--type-body-sm`, `--type-body`, `--type-lead`, `--type-h3`, `--type-h2`, `--type-display-min`, `--type-display` | 10, 12, 13, 14, 15, 16, 18, 20, 24, 30, 36 px |
| Interlettrage | `--letter-snug`, `--letter-tight`, `--letter-display`, `--letter-caps` | −0,01, −0,015, −0,025, 0,16 em |
| Coins | `--radius`, `--label-radius`, `--inset-radius`, `--inline-radius` | 14, 6, 8, 4 px |
| Traits et focus | `--border-hairline`, `--border-thick`, `--border-accent`, `--focus-width`, `--focus-offset`, `--underline-offset` | 1, 3, 4, 2, 3, 3 px |
| Hauteurs et largeurs | `--control`, `--control-sm`, `--header-height`, `--header-height-sm`, `--page-max`, `--measure-legal`, `--measure-state`, `--menu-min`, `--account-name-max`, `--account-name-max-sm` | 44, 32, 64, 60, 1120, 760, 650, 200, 200, 140 px |

Côté Tailwind, les échelles du kit suffisent (`gap-6`, `text-sm`, `h-11`…) ;
`max-w-page` donne la largeur des pages (`--container-page`) et `rounded-label` le
coin des étiquettes. Une nouvelle mesure s’ajoute d’abord comme jeton dans
`theme.css`, puis s’utilise.

Le compteur du kit le vérifie : `site.config.json` allume les outils du design
system (`designSystem`), et l’étape statique de `pnpm test` lance
`scripts/design-system/hand-values.mjs`, qui compte les valeurs écrites à la main
par fichier. Sa référence, `tests/fixtures/ds-hand-values.json`, ne peut que
baisser : il n’y reste que la primitive `button.tsx` du kit, livrée telle quelle.
Une valeur qui doit rester hors des échelles se justifie par un commentaire juste
au-dessus, avec « (reported) ».

## Clair et sombre

Le site public a deux thèmes. Par défaut il suit le réglage du système
(`prefers-color-scheme`) ; le bouton de l’en-tête (`ThemeToggle`) passe de
« système » à « clair » puis « sombre », et le choix est gardé dans le navigateur
(`localStorage['site-theme']`). Le thème est la classe `dark` sur `<html>`, celle
qu’attendent les variantes `dark:` des primitives shadcn.

- **Le mécanisme est dans le socle** (`src/core/ui/theme/`) : la préférence, le
  script `ThemeScript` placé dans le `<head>` du layout public (il applique le
  thème avant le premier affichage, donc sans flash, et porte le nonce de la CSP),
  et le bouton. Le script ne s’exécute que depuis le HTML du serveur : dans le
  navigateur (`InlineScript`), il est rendu en `type="text/plain"`, si bien qu’une
  navigation côté client (changement de langue) ne produit pas de `<script>` que
  React signalerait ; `ThemeSync` réapplique alors le thème avant l’affichage
  (`useLayoutEffect`), sans image claire pendant le changement. Un site n’y touche pas.
- **La palette est au site** : `theme.css` définit chaque couleur deux fois, dans
  `:root` (clair) et `.dark` (sombre). Changer l’allure d’un site, c’est changer ces
  deux blocs. `tests/theme-contrast.test.ts` vérifie que chaque couleur du clair a sa
  valeur sombre, les contrastes AA des deux thèmes, et l’absence de couleur écrite
  en dur dans les styles et composants publics.
- L’administration Payload garde son propre thème ; les emails gardent leurs
  couleurs fixes.

Utiliser les classes sémantiques (`bg-primary`, `text-muted-foreground`,
`border-input`, etc.) plutôt que des couleurs recopiées dans les pages : c’est ce
qui fait fonctionner le mode sombre partout. Les styles
de pages vivent dans `@layer components` pour que les utilitaires et variantes
puissent les surcharger sans une course à la spécificité. Les anciens styles
qui redessinaient tous les `input`, `select` et boutons ont été supprimés.

## Compositions

Un lien reste un lien, même avec l’apparence d’un bouton :

```tsx
<Button asChild size="lg">
  <Link href="/fr/commande">Commander</Link>
</Button>
```

Une action indique explicitement son type (`button` ou `submit`). Réutiliser
`TextField` pour les champs avec libellé ; fournir un identifiant unique, le nom
natif du champ et les contraintes HTML. Il associe les textes d’aide et d’erreur
via `aria-describedby`, et transmet `aria-invalid`, `required`, `disabled` et les refs.
Les champs de Checkout utilisent `useId` pour éviter les doublons d’identifiants.

Les menus format/pays utilisent désormais le `Select` Radix du registre, téléchargé
avec `pnpm ui:add select --yes` : menu personnalisé, navigation clavier et contrôle
natif masqué pour la sérialisation FormData. Les déclencheurs et options ont un curseur
pointer, un survol et un focus visibles. Le bouton de fichier utilise également
un fond et un curseur explicites ; les contrôles désactivés gardent leur état dédié. Les groupes
utilisent `FieldSet`/`FieldLegend`. Les messages passent par `Notice` ; les erreurs
ne sont pas distinguées uniquement par la couleur.

Éviter les wrappers qui ne font que renommer un composant. Créer une composition
lorsqu’elle porte une règle réutilisable, comme l’association label/aide/erreur.
Le format monétaire, les requêtes réseau et les règles de commande restent dans
les composants métier ou leurs couches dédiées.

## Garde-fous et validation

ESLint empêche les contrôles bruts (`button`, `input`, `select`, `label`, `textarea`)
dans les pages et composants publics concernés, et réserve les imports directs
de Radix/CVA aux primitives. Les composants UI, formulaires et messages ne doivent
pas importer le domaine, les collections, Payload ni Stripe.
Le cliquet des valeurs écrites à la main (« Les jetons du site ») tourne dans
l’étape statique de `pnpm test`.

```sh
pnpm test
```

La suite couvre les états désactivés, les liens de bouton, les associations
accessibles, les erreurs, les fusions de classes, le parcours client FR/EN, les
échanges HTTP et le build Tailwind/Next réel. Les primitives sont lintées, sans
exclusion des fichiers téléchargés. Les contrôles visuels et les tests navigateur
restent différés, conformément à la stratégie de tests du projet.

Références officielles : [installation Next.js](https://ui.shadcn.com/docs/installation/next),
[CLI](https://ui.shadcn.com/docs/cli), [Tailwind v4](https://ui.shadcn.com/docs/tailwind-v4).

## Validation des formulaires

Le configurateur de commande utilise React Hook Form et `@hookform/resolvers/zod`.
Les règles d’interface sont dans `src/modules/commerce/ui/checkout-schema.ts`, avec un
type déduit du schéma et des messages traduits. Le domaine garde ses propres
validations indépendantes de Zod ; les contrôles client ne remplacent pas ceux du serveur.

- Les champs texte utilisent `register` avec le `TextField` partagé et sa ref.
- Les Select shadcn et le champ fichier utilisent `Controller`.
- Le formulaire porte `noValidate` et désactive la validation native de RHF : aucune
  bulle HTML ; les attributs `required` restent présents pour la sémantique.
- Validation au premier blur, puis pendant la correction ; après soumission, les
  erreurs sont affichées sous les champs et le premier champ invalide reçoit le focus
  dans l’ordre visuel (les champs `Controller` et `register` ne se montent pas dans cet ordre).
- Le code postal dépend du pays et est revalidé au changement de celui-ci.
- Les erreurs serveur identifiables sont rattachées aux champs ; indisponibilité,
  quota et changement de devis utilisent le message global. La saisie est conservée.
- Le multipart est construit à partir des valeurs validées, avec le fichier choisi.
  La protection contre les doubles soumissions et le contrôle du devis sont conservés.

### Adresse avec suggestions

`pnpm ui:add combobox --yes` a installé le Combobox officiel et ses dépendances
`input-group` et `textarea`. Le registre shadcn utilise ici Base UI, même avec le
preset Radix ; cet import reste limité à `src/core/ui`. Les composants Button
et Input déjà adaptés n’ont pas été écrasés. `addresses/ui/AddressField` compose ces
primitives avec le chargement des suggestions, les messages FR/EN et les erreurs
du formulaire. La navigation clavier et les rôles ARIA sont fournis par Combobox.
