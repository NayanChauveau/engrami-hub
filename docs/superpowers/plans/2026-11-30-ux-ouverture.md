# Corrections UX avant ouverture — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rendre engrami.app ouvrable : textes légaux réels, parcours apprenant « connecter Anki → Suivre » partout, espace compte et auteur cohérents, extension installable depuis AnkiWeb.

**Architecture:** Les composants génériques (modale, liens de la page 404/erreur, en-tête de maintenance) vont d'abord dans site-starter puis sont recopiés dans le hub (règle « le starter avance avec les sites »). Tout le reste est dans le hub (`src/modules/{decks,accounts}`, `src/site`, `content/guide`), plus la publication de l'extension (dépôt `engrami`, `addon/`).

**Tech Stack:** Next 16, Payload 3, React, Tailwind, `radix-ui` (déjà dépendance du starter), tests `node:test` + Testing Library, Playwright (`pnpm test --group=browser`), add-on Python (uv, pytest).

**Spec:** `docs/superpowers/specs/2026-11-30-revue-ux-ouverture.md` (points 1 à 18).

## Global Constraints

- Français : « extension » pour l'add-on Anki, jamais « plugin » ; anglais : « add-on ».
- Langue affichée par son nom (`languageAutonym`, ex. « Français »), jamais par son code, sauf dans les adresses et identifiants techniques.
- Pas de mot « hub » dans les textes visibles ; dire « Engrami » ou « ce site ».
- Chaque texte existe en fr et en (messages typés `satisfies` existants).
- Accessibilité : axe propre en clair et en sombre, pas de débordement à 390 px (tests e2e existants à garder verts).
- Commits sur une branche de travail par dépôt, jamais sur `main` ; push et fusion seulement avec l'accord du propriétaire.

## Review Focus

- Visiteur connecté arrivant d'un lien externe (navigation cross-site) sur la page d'un deck : doit voir « Suivre dans Anki » ou « Suivi », comme l'en-tête (tâche 4).
- Visiteur connecté sur la page d'un deck **en attente** dont il n'est pas l'auteur : la page reste introuvable (la lecture « affichage » de la session ne doit pas élargir l'accès) (tâche 4).
- Fermer la modale de jeton sans avoir copié : le jeton n'est plus jamais affiché, et la page explique comment le régénérer (tâche 9).
- Pages légales déjà modifiées dans l'admin : la migration ne les écrase jamais (tâche 10).
- Apprenant sans compte Anki connecté qui clique « Suivre » : la page lui dit de connecter Anki, avec le lien vers le guide apprenant (tâche 6).

---

### Task 1 (site-starter) : composant modale

**Files:**
- Create: `site-starter/src/core/ui/dialog.tsx`
- Test: `site-starter/tests/dialog.ui.test.tsx`
- Modify: `site-starter/starter.json` (déclarer le fichier dans la pièce `core` UI, comme `select.tsx`)

**Interfaces:**
- Produces: `Dialog`, `DialogTrigger`, `DialogContent({ title, description?, children })`, `DialogClose`, `DialogFooter` — enveloppes de `Dialog` de `radix-ui`, au style des autres composants de `src/core/ui` (tokens du thème, clair/sombre, focus visible, bouton fermer avec libellé accessible).

- [ ] **Step 1:** test `dialog: opens on trigger, traps focus, closes on Escape and returns focus to the trigger` (Testing Library : `getByRole('dialog', { name: title })`, `keyboard('{Escape}')`, `document.activeElement === trigger`).
- [ ] **Step 2:** lancer `node --import tsx --test tests/dialog.ui.test.tsx` → FAIL (module absent).
- [ ] **Step 3:** implémenter `dialog.tsx` sur `Dialog` de `radix-ui` (overlay, contenu centré, `max-w` 32rem, plein écran sous 390 px avec marges de 16 px).
- [ ] **Step 4:** relancer le test → PASS ; `pnpm lint` et `pnpm test --group=static` verts.
- [ ] **Step 5:** commit `feat(ui): Dialog component`.

### Task 2 (site-starter) : flèche de la 404/erreur et en-tête de maintenance

**Files:**
- Modify: `site-starter/src/app/(frontend)/[locale]/not-found.tsx:20`, `.../error.tsx:26` — remplacer `↗` par `←` placé avant le texte (« ← Revenir à l'accueil ») ; « Réessayer » sans flèche.
- Modify: `site-starter/src/site/SiteChrome.tsx` — quand la page est celle de maintenance (viewer `null` **et** prop `maintenance`), l'en-tête n'affiche ni liens de navigation ni menu mobile, seulement l'identité, le sélecteur de langue et le thème.
- Test: `site-starter/tests/site-chrome.ui.test.tsx`, `tests/e2e/site.spec.ts`

- [ ] **Step 1:** test unitaire `the maintenance header shows no navigation links` (`queryAllByRole('link')` limité au logo et aux langues) ; adapter l'e2e 404 (`getByRole('link', { name: /Revenir à l’accueil/ })` sans `↗`).
- [ ] **Step 2:** FAIL, puis implémenter (prop `maintenance?: boolean` sur `SiteHeader`, passée par `Maintenance.tsx`).
- [ ] **Step 3:** `pnpm test` complet du starter vert.
- [ ] **Step 4:** commit `fix(site): internal links without the external arrow; no navigation on the maintenance page`.

### Task 3 (hub) : reprendre les tâches 1 et 2 du starter

**Files:** les mêmes chemins dans `deckdock-hub` ; `starter.json` du hub.

- [ ] **Step 1:** recopier `dialog.tsx`, les modifications de `not-found.tsx`, `error.tsx`, `SiteChrome.tsx`, `Maintenance.tsx` et leurs tests ; déclarer `dialog.tsx` dans `starter.json`.
- [ ] **Step 2:** `HUB_PYTHON=/opt/homebrew/bin/python3.14 pnpm test:unit` et `pnpm lint` verts.
- [ ] **Step 3:** commit `chore: take the starter's Dialog, 404 arrow and maintenance header`.

### Task 4 (hub) : session lue comme l'en-tête pour l'affichage

**Files:**
- Modify: `src/modules/decks/ui/session.ts` — ajouter `displayedCustomer(payload): Promise<number | null>` : même lecture que `requestViewer` (`src/site/PublicShell.tsx:36`) — cookies visiteur seulement, en-tête `sec-fetch-site: same-origin` forcé, lecture seule.
- Modify: `src/modules/decks/ui/DeckPage.tsx` (statut « Suivre », `viewer` des decks en attente), les pages de l'espace auteur qui rendent (`AuthorDecksPage.tsx`, `AuthorDeckPage.tsx`, `FollowsPage.tsx`, `DevicesPage.tsx`) — `signedInCustomer` → `displayedCustomer` pour **rendre** ; les actions serveur (`ui/actions.ts`) gardent `signedInCustomer` (contrôle CSRF intact).
- Test: `tests/decks.session.test.ts`, `tests/e2e/decks-catalogue.spec.ts`

**Interfaces:**
- Produces: `displayedCustomer(payload: Payload): Promise<number | null>`.

- [ ] **Step 1:** test unitaire `displayedCustomer reads the visitor session even on a cross-site navigation, never the administrator's` (en-têtes `sec-fetch-site: cross-site` + cookie visiteur → id ; cookie admin seul → null).
- [ ] **Step 2:** e2e `a signed-in visitor arriving from another site sees « Suivre dans Anki »` : `page.goto(deckPath, { referer: 'https://example.test/' })` après connexion, attendre `getByRole('button', { name: t.follow })`.
- [ ] **Step 3:** e2e `a pending deck stays missing for another signed-in visitor` (déjà couvert dans `decks-author.spec.ts` : vérifier qu'il reste vert).
- [ ] **Step 4:** implémenter, puis `pnpm test --group=web` et `--group=browser` verts.
- [ ] **Step 5:** commit `fix(decks): pages read the visitor session like the header (links from other sites)`.

### Task 5 (hub) : vocabulaire et langues

**Files:**
- Modify: `src/modules/decks/catalogue-messages.ts`, `src/modules/decks/messages.ts`, `src/site/home-content.ts`, `content/guide/fr/*.md` — « plugin » → « extension » ; « hub » → « Engrami »/« ce site » dans les textes visibles.
- Modify: `src/modules/decks/catalogue-messages.ts:11,104` — supprimer `searchHint` et son rendu dans `CatalogueView.tsx`.
- Modify: `src/modules/decks/ui/CatalogueView.tsx:110` — filtres : la langue de la page en premier, puis les autres par nom.
- Modify: `src/modules/decks/ui/components/DeckCard.tsx`, `DeckView.tsx:69` (« Langues »), libellé « Adresse de l'édition {code} » → « Adresse de l'édition {nom} » — `languageAutonym` partout.
- Test: `tests/decks.catalogue.ui.test.tsx`, `tests/decks.page.ui.test.tsx`, `tests/copy.test.ts` (nouveau)

- [ ] **Step 1:** test `copy: no « plugin » and no « hub » in visible French and English texts` — parcourt les objets de messages (`deckMessages`, `catalogueMessages`, `homeContent`, `accountMessages`) et les fichiers `content/guide/**/*.md`, échoue sur `/\bplugin\b/i` (fr) et `/\bhub\b/i` (hors identifiants `engrami-hub`).
- [ ] **Step 2:** tests de rendu : la carte affiche « Français » (pas « fr ») ; sur `/fr/decks` le premier filtre après « Toutes les langues » est « Français » ; plus de texte d'aide sous la recherche.
- [ ] **Step 3:** FAIL → implémenter → PASS ; `pnpm test:unit` vert.
- [ ] **Step 4:** commit `fix(copy): « extension », language names, no internal words`.

### Task 6 (hub) : le parcours « Suivre » partout

**Files:**
- Modify: `src/site/home-content.ts:32-45,78-90` — trois étapes : « Trouvez un deck » / « Connectez Anki, une fois » (« Installez l'extension Engrami, puis Outils › Engrami › Se connecter. ») / « Suivez, c'est tout » (« Cliquez sur Suivre dans Anki : le deck s'installe et se met à jour, votre progression reste. ») ; bouton secondaire « Installer l'extension » (`ADDON_URL`).
- Modify: `src/modules/decks/catalogue-messages.ts:6-8` — intro : « Choisissez un deck et cliquez sur Suivre dans Anki : il s'installe tout seul dans votre Anki connecté. »
- Modify: `src/modules/decks/ui/DeckView.tsx:127-170` + `FollowButton.tsx` — encadré « Suivre ce deck dans Anki » : onglets d'édition, `FollowButton` en principal, ligne d'aide « Il s'installe tout seul dans Anki connecté à votre compte. » avec lien **« Comment connecter Anki ? »** vers la page guide apprenant (tâche 7) ; puis un `<details>` « Ou ajouter à la main » contenant l'adresse, « Copier », les étapes manuelles et « Installer l'extension ».
- Test: `tests/decks.page.ui.test.tsx`, `tests/site-home.ui.test.tsx`, `tests/e2e/decks-catalogue.spec.ts:163-200`

- [ ] **Step 1:** tests de rendu : l'encadré a un seul bouton principal (« Suivre dans Anki » / « Se connecter pour suivre ») ; l'adresse est dans un `details` fermé par défaut (`getByText(address)` non visible avant clic sur « Ou ajouter à la main ») ; le lien « Comment connecter Anki ? » pointe vers `guidePath(locale, learnerSlug)`.
- [ ] **Step 2:** adapter l'e2e : ouvrir « Ou ajouter à la main » avant « Copier ».
- [ ] **Step 3:** FAIL → implémenter → PASS ; `pnpm test --group=browser` vert.
- [ ] **Step 4:** commit `feat(decks): « Suivre » is the way in; the address goes under « Ou ajouter à la main »`.

### Task 7 (hub) : guide des apprenants

**Files:**
- Create: `content/guide/fr/utiliser-engrami.md`, `content/guide/en/using-engrami.md` — sections : Installer l'extension (lien AnkiWeb, code d'installation), Connecter Anki à votre compte (étapes actuelles de « Comment ça marche »), Suivre un deck, Mises à jour et progression, Ne plus suivre, Déconnecter un appareil, Ajouter à la main par l'adresse.
- Modify: `src/core/i18n/guide.ts:8` — `{ fr: 'utiliser-engrami', en: 'using-engrami' }` en **premier** ; exporter `learnerGuideSlug`.
- Modify: `src/site/guide/GuidePage.tsx` (accueil du guide) — deux blocs : « Pour apprendre » (la nouvelle page) et « Pour publier » (les quatre pages auteurs) ; titre « Guide » (plus « Guide des auteurs »).
- Modify: `content/guide/{fr,en}/comment-ca-marche.md` / `how-it-works.md` — retirer « Connecter Anki à votre compte », « Suivre un deck depuis le site » et « une page d'installation en un clic arrive bientôt » ; un lien vers la page apprenant à la place.
- Test: `tests/guide.test.ts`, `tests/e2e/guide.spec.ts`

**Interfaces:**
- Produces: `learnerGuideSlug: Record<Locale, string>` (utilisé par la tâche 6).

- [ ] **Step 1:** test `guide: the learner page comes first and the home lists « Pour apprendre » then « Pour publier »` ; test `guide: no « arrive bientôt » in any page`.
- [ ] **Step 2:** FAIL → écrire les pages → PASS ; e2e guide vert.
- [ ] **Step 3:** commit `docs(guide): a learner guide, apart from the authors' one`.

### Task 8 (hub) : page compte et navigation unique

**Files:**
- Modify: `src/modules/decks/adapters/payload/account-deletion.ts:24` (`accountLinks`) — ordre : « Mes decks suivis », « Appareils connectés », « Espace auteur » (ex-« Mes decks »).
- Modify: `src/modules/accounts/messages.ts:46` — `signOutEverywhere` : « Fermer toutes mes sessions web » (en : « Sign out of every browser ») ; aide : « Vos Anki connectés restent connectés : gérez-les dans Appareils connectés. »
- Modify: `src/modules/accounts/ui/AccountPage.tsx` + `src/modules/decks/ui/AuthorShell.tsx` — la page compte est rendue dans la même coque que l'espace auteur (barre latérale) ; libellés identiques partout : « Decks suivis », « Appareils connectés », « Espace auteur », « Compte », « Guide ». Le shell vit dans `accounts` (générique) et les modules y ajoutent leurs liens via `accountLinks` (pas d'import de `decks` dans `accounts`).
- Test: `tests/accounts.ui.test.tsx`, `tests/decks.ui.test.tsx`, `tests/architecture.test.ts` (reste vert)

- [ ] **Step 1:** tests : la page compte a une `navigation` « Pages de votre compte » dont les liens sont dans l'ordre ci-dessus ; le bouton s'appelle « Fermer toutes mes sessions web » ; l'espace auteur affiche la même navigation (mêmes libellés).
- [ ] **Step 2:** FAIL → implémenter → PASS ; `pnpm test:unit` et e2e comptes verts.
- [ ] **Step 3:** commit `feat(account): one navigation for every account page; followed decks first`.

### Task 9 (hub) : espace auteur — statut et modale de jeton

**Files:**
- Modify: `src/modules/decks/messages.ts` — `status.awaitingFirstVersion` : « En attente de la première version » (en : « Waiting for a first version »).
- Modify: `src/modules/decks/ui/AuthorDecksView.tsx:125` (`Status`) et `AuthorDeckView.tsx:84` — un deck `pending` sans version reçue affiche ce statut ; texte d'aide « Publiez une première version depuis votre dépôt : elle sera ensuite relue avant d'apparaître dans le catalogue. »
- Modify: `src/modules/decks/ui/AuthorDecksView.tsx`, `NewDeckForm.tsx`, `TokenReveal.tsx`, `TokenPanel.tsx` — « + Nouveau deck » ouvre un `Dialog` (tâche 3) avec le formulaire ; après création, le même dialogue montre le jeton (`CopyField`) avec l'avertissement « Copiez ce jeton maintenant : il ne sera plus affiché. Perdu ? Régénérez-le depuis la page du deck. » et un bouton « J'ai copié le jeton » qui ferme. « Régénérer le jeton » ouvre le même affichage dans un `Dialog`. Le formulaire permanent en bas de page disparaît.
- Test: `tests/decks.ui.test.tsx`, `tests/e2e/decks-author.spec.ts`

- [ ] **Step 1:** tests de rendu : statut « En attente de la première version » pour un deck sans version ; « En attente de validation » dès qu'une version est reçue.
- [ ] **Step 2:** e2e : « + Nouveau deck » → dialogue → identifiant → « Créer le deck » → le jeton `enk_` est visible dans le dialogue → « J'ai copié le jeton » → dialogue fermé, jeton absent de la page ; recharger : jeton toujours absent.
- [ ] **Step 3:** FAIL → implémenter → PASS ; `pnpm test --group=browser` vert.
- [ ] **Step 4:** commit `feat(author): token shown once in a dialog; « En attente de la première version »`.

### Task 10 (hub) : textes légaux et conditions d'utilisation

**Files:**
- Modify: `src/core/i18n/legal.ts` — clé `terms` : libellés « Conditions d'utilisation » / « Terms of use », slugs `conditions-d-utilisation` / `terms-of-use` ; redirection permanente des anciens slugs (`next.config.mjs` `redirects`).
- Create: `src/site/legal-texts.ts` — textes fr/en (mentions légales, conditions d'utilisation, confidentialité) d'un hub gratuit : éditeur, hébergeur (VPS), comptes par lien magique, données traitées (e-mail, appareils Anki connectés, suivis, journaux techniques), durées, droits RGPD, contenus des auteurs sous leurs licences, modération et retrait, contact `bonjour@engrami.app`. Valeurs d'identité fournies par le propriétaire (voir « Entrées du propriétaire »).
- Create: `src/migrations/<date>_legal_texts.ts` — remplace le contenu des pages légales **seulement** s'il est encore égal au texte d'exemple de `legal-placeholders.ts` (comparaison du texte brut) ; sinon ne touche à rien.
- Test: `tests/legal.test.ts`, `tests/decks.integration.ts` ou nouveau `tests/legal.integration.ts`

- [ ] **Step 1:** test d'intégration `legal texts: the migration replaces untouched placeholders and leaves edited pages alone` (base avec placeholder → texte Engrami ; base avec texte modifié → inchangé).
- [ ] **Step 2:** test `legal: no bracketed placeholder ([…]) in the Engrami texts` et redirection `/fr/conditions-generales-de-vente` → `/fr/conditions-d-utilisation` (308).
- [ ] **Step 3:** FAIL → implémenter → PASS ; `pnpm test` complet vert (migration incluse).
- [ ] **Step 4:** commit `feat(legal): Engrami's legal texts and terms of use`.

### Task 11 (engrami + propriétaire) : extension installable

**Files:**
- Modify: `engrami/.github/workflows/addon.yml` — sur tag `addon-v*`, publier une release GitHub avec `engrami-<version>.ankiaddon` (artefact déjà construit par `scripts/package.py`).
- Modify: `engrami/addon/pyproject.toml` — version `1.0.0` ; `addon/src/engrami_addon/config.json` — `hub_url` par défaut `https://engrami.app`.
- Modify (hub): `src/modules/decks/ui/DeckView.tsx:16` `ADDON_URL` → page AnkiWeb de l'extension (fournie par le propriétaire) ; le guide apprenant donne le **code d'installation** AnkiWeb.
- Test: `engrami/addon/tests/test_package.py` (le paquet contient `config.json` avec `hub_url` = `https://engrami.app`).

- [ ] **Step 1:** test du paquet ; FAIL → implémenter → PASS (`uv run pytest -q`).
- [ ] **Step 2:** commit `feat(addon): 1.0.0 points to engrami.app; release package on tag`.
- [ ] **Step 3 (propriétaire):** envoyer `engrami-1.0.0.ankiaddon` sur AnkiWeb (nouvelle fiche « Engrami », ou mise à jour de la fiche Deck Manager 932198090) et communiquer l'adresse et le code.
- [ ] **Step 4:** mettre `ADDON_URL` et le code dans le hub, commit `feat(decks): install the add-on from AnkiWeb`.

## Entrées du propriétaire (avant les tâches 10 et 11)

- Mentions légales : éditeur (nom, ou statut d'éditeur non professionnel avec les seules coordonnées de l'hébergeur), e-mail de contact (proposé : `bonjour@engrami.app`), hébergeur du VPS (Hostinger ? à confirmer).
- AnkiWeb : publication de l'extension (compte du propriétaire) — nouvelle fiche ou reprise de la fiche Deck Manager.
- Ouverture : décocher « Site en maintenance » une fois les tâches 1 à 11 en ligne.

## Ordre conseillé

Starter (1, 2) → hub (3, 4, 5, 6, 7, 8, 9) → entrées du propriétaire → hub (10) et extension (11) → ouverture.
