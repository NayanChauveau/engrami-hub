# UX fixes before opening — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make engrami.app ready to open: real legal texts, the "connect Anki → Follow" learner journey everywhere, a consistent account and author space, an add-on installable from AnkiWeb.

**Architecture:** The generic components (dialog, links of the 404/error page, maintenance header) go into site-starter first, then are copied into the hub (rule « le starter avance avec les sites », "the starter moves forward with the sites"). Everything else is in the hub (`src/modules/{decks,accounts}`, `src/site`, `content/guide`), plus publishing the add-on (`engrami` repository, `addon/`).

**Tech Stack:** Next 16, Payload 3, React, Tailwind, `radix-ui` (already a starter dependency), `node:test` + Testing Library tests, Playwright (`pnpm test --group=browser`), Python add-on (uv, pytest).

**Spec:** `docs/superpowers/specs/2026-11-30-pre-launch-ux-review.md` (points 1 to 18).

## Global Constraints

- French: « extension » for the Anki add-on, never « plugin »; English: "add-on".
- A language is shown by its name (`languageAutonym`, e.g. « Français »), never by its code, except in addresses and technical identifiers.
- No word « hub » in visible texts; say « Engrami » or « ce site ».
- Every text exists in fr and en (existing typed `satisfies` messages).
- Accessibility: axe clean in light and dark, no overflow at 390 px (existing e2e tests to keep green).
- Commits on a working branch per repository, never on `main`; push and merge only with the owner's agreement.

## Review Focus

- A signed-in visitor arriving from an external link (cross-site navigation) on a deck page: must see « Suivre dans Anki » or « Suivi », like the header (task 4).
- A signed-in visitor on the page of a **pending** deck they do not own: the page stays not found (the "display" reading of the session must not widen access) (task 4).
- Closing the token dialog without having copied it: the token is never shown again, and the page explains how to regenerate it (task 9).
- Legal pages already changed in the admin: the migration never overwrites them (task 10).
- A learner with no connected Anki account who clicks « Suivre »: the page tells them to connect Anki, with the link to the learner guide (task 6).

---

### Task 1 (site-starter): dialog component

**Files:**
- Create: `site-starter/src/core/ui/dialog.tsx`
- Test: `site-starter/tests/dialog.ui.test.tsx`
- Modify: `site-starter/starter.json` (declare the file in the `core` UI piece, like `select.tsx`)

**Interfaces:**
- Produces: `Dialog`, `DialogTrigger`, `DialogContent({ title, description?, children })`, `DialogClose`, `DialogFooter` — wrappers of `radix-ui`'s `Dialog`, styled like the other components of `src/core/ui` (theme tokens, light/dark, visible focus, close button with an accessible label).

- [ ] **Step 1:** test `dialog: opens on trigger, traps focus, closes on Escape and returns focus to the trigger` (Testing Library: `getByRole('dialog', { name: title })`, `keyboard('{Escape}')`, `document.activeElement === trigger`).
- [ ] **Step 2:** run `node --import tsx --test tests/dialog.ui.test.tsx` → FAIL (module missing).
- [ ] **Step 3:** implement `dialog.tsx` on `radix-ui`'s `Dialog` (overlay, centred content, `max-w` 32rem, full screen under 390 px with 16 px margins).
- [ ] **Step 4:** run the test again → PASS; `pnpm lint` and `pnpm test --group=static` green.
- [ ] **Step 5:** commit `feat(ui): Dialog component`.

### Task 2 (site-starter): 404/error arrow and maintenance header

**Files:**
- Modify: `site-starter/src/app/(frontend)/[locale]/not-found.tsx:20`, `.../error.tsx:26` — replace `↗` with `←` placed before the text (« ← Revenir à l'accueil »); « Réessayer » without an arrow.
- Modify: `site-starter/src/site/SiteChrome.tsx` — when the page is the maintenance page (viewer `null` **and** the `maintenance` prop), the header shows no navigation links and no mobile menu, only the identity, the language switcher and the theme.
- Test: `site-starter/tests/site-chrome.ui.test.tsx`, `tests/e2e/site.spec.ts`

- [ ] **Step 1:** unit test `the maintenance header shows no navigation links` (`queryAllByRole('link')` limited to the logo and the languages); adapt the 404 e2e (`getByRole('link', { name: /Revenir à l’accueil/ })` without `↗`).
- [ ] **Step 2:** FAIL, then implement (a `maintenance?: boolean` prop on `SiteHeader`, passed by `Maintenance.tsx`).
- [ ] **Step 3:** the starter's full `pnpm test` green.
- [ ] **Step 4:** commit `fix(site): internal links without the external arrow; no navigation on the maintenance page`.

### Task 3 (hub): take over the starter's tasks 1 and 2

**Files:** the same paths in `deckdock-hub`; the hub's `starter.json`.

- [ ] **Step 1:** copy `dialog.tsx`, the changes to `not-found.tsx`, `error.tsx`, `SiteChrome.tsx`, `Maintenance.tsx` and their tests; declare `dialog.tsx` in `starter.json`.
- [ ] **Step 2:** `HUB_PYTHON=/opt/homebrew/bin/python3.14 pnpm test:unit` and `pnpm lint` green.
- [ ] **Step 3:** commit `chore: take the starter's Dialog, 404 arrow and maintenance header`.

### Task 4 (hub): session read like the header for display

**Files:**
- Modify: `src/modules/decks/ui/session.ts` — add `displayedCustomer(payload): Promise<number | null>`: the same reading as `requestViewer` (`src/site/PublicShell.tsx:36`) — visitor cookies only, the `sec-fetch-site: same-origin` header forced, read-only.
- Modify: `src/modules/decks/ui/DeckPage.tsx` (« Suivre » status, `viewer` of pending decks), the author-space pages that render (`AuthorDecksPage.tsx`, `AuthorDeckPage.tsx`, `FollowsPage.tsx`, `DevicesPage.tsx`) — `signedInCustomer` → `displayedCustomer` to **render**; the server actions (`ui/actions.ts`) keep `signedInCustomer` (CSRF check intact).
- Test: `tests/decks.session.test.ts`, `tests/e2e/decks-catalogue.spec.ts`

**Interfaces:**
- Produces: `displayedCustomer(payload: Payload): Promise<number | null>`.

- [ ] **Step 1:** unit test `displayedCustomer reads the visitor session even on a cross-site navigation, never the administrator's` (headers `sec-fetch-site: cross-site` + visitor cookie → id; admin cookie alone → null).
- [ ] **Step 2:** e2e `a signed-in visitor arriving from another site sees « Suivre dans Anki »`: `page.goto(deckPath, { referer: 'https://example.test/' })` after signing in, wait for `getByRole('button', { name: t.follow })`.
- [ ] **Step 3:** e2e `a pending deck stays missing for another signed-in visitor` (already covered in `decks-author.spec.ts`: check that it stays green).
- [ ] **Step 4:** implement, then `pnpm test --group=web` and `--group=browser` green.
- [ ] **Step 5:** commit `fix(decks): pages read the visitor session like the header (links from other sites)`.

### Task 5 (hub): vocabulary and languages

**Files:**
- Modify: `src/modules/decks/catalogue-messages.ts`, `src/modules/decks/messages.ts`, `src/site/home-content.ts`, `content/guide/fr/*.md` — « plugin » → « extension »; « hub » → « Engrami »/« ce site » in visible texts.
- Modify: `src/modules/decks/catalogue-messages.ts:11,104` — remove `searchHint` and its rendering in `CatalogueView.tsx`.
- Modify: `src/modules/decks/ui/CatalogueView.tsx:110` — filters: the page's language first, then the others by name.
- Modify: `src/modules/decks/ui/components/DeckCard.tsx`, `DeckView.tsx:69` (« Langues »), the label « Adresse de l'édition {code} » → « Adresse de l'édition {nom} » — `languageAutonym` everywhere.
- Test: `tests/decks.catalogue.ui.test.tsx`, `tests/decks.page.ui.test.tsx`, `tests/copy.test.ts` (new)

- [ ] **Step 1:** test `copy: no « plugin » and no « hub » in visible French and English texts` — goes through the message objects (`deckMessages`, `catalogueMessages`, `homeContent`, `accountMessages`) and the `content/guide/**/*.md` files, fails on `/\bplugin\b/i` (fr) and `/\bhub\b/i` (except `engrami-hub` identifiers).
- [ ] **Step 2:** rendering tests: the card shows « Français » (not « fr »); on `/fr/decks` the first filter after « Toutes les langues » is « Français »; no more help text under the search.
- [ ] **Step 3:** FAIL → implement → PASS; `pnpm test:unit` green.
- [ ] **Step 4:** commit `fix(copy): « extension », language names, no internal words`.

### Task 6 (hub): the « Suivre » journey everywhere

**Files:**
- Modify: `src/site/home-content.ts:32-45,78-90` — three steps: « Trouvez un deck » / « Connectez Anki, une fois » (« Installez l'extension Engrami, puis Outils › Engrami › Se connecter. ») / « Suivez, c'est tout » (« Cliquez sur Suivre dans Anki : le deck s'installe et se met à jour, votre progression reste. »); secondary button « Installer l'extension » (`ADDON_URL`).
- Modify: `src/modules/decks/catalogue-messages.ts:6-8` — intro: « Choisissez un deck et cliquez sur Suivre dans Anki : il s'installe tout seul dans votre Anki connecté. »
- Modify: `src/modules/decks/ui/DeckView.tsx:127-170` + `FollowButton.tsx` — the « Suivre ce deck dans Anki » box: edition tabs, `FollowButton` as the main action, a help line « Il s'installe tout seul dans Anki connecté à votre compte. » with a **« Comment connecter Anki ? »** link to the learner guide page (task 7); then a `<details>` « Ou ajouter à la main » holding the address, « Copier », the manual steps and « Installer l'extension ».
- Test: `tests/decks.page.ui.test.tsx`, `tests/site-home.ui.test.tsx`, `tests/e2e/decks-catalogue.spec.ts:163-200`

- [ ] **Step 1:** rendering tests: the box has a single main button (« Suivre dans Anki » / « Se connecter pour suivre »); the address is in a `details` closed by default (`getByText(address)` not visible before clicking « Ou ajouter à la main »); the « Comment connecter Anki ? » link points to `guidePath(locale, learnerSlug)`.
- [ ] **Step 2:** adapt the e2e: open « Ou ajouter à la main » before « Copier ».
- [ ] **Step 3:** FAIL → implement → PASS; `pnpm test --group=browser` green.
- [ ] **Step 4:** commit `feat(decks): « Suivre » is the way in; the address goes under « Ou ajouter à la main »`.

### Task 7 (hub): learners' guide

**Files:**
- Create: `content/guide/fr/utiliser-engrami.md`, `content/guide/en/using-engrami.md` — sections: Install the add-on (AnkiWeb link, install code), Connect Anki to your account (the current steps of « Comment ça marche »), Follow a deck, Updates and progress, Unfollow, Disconnect a device, Add by hand with the address.
- Modify: `src/core/i18n/guide.ts:8` — `{ fr: 'utiliser-engrami', en: 'using-engrami' }` **first**; export `learnerGuideSlug`.
- Modify: `src/site/guide/GuidePage.tsx` (guide home) — two blocks: « Pour apprendre » (the new page) and « Pour publier » (the four author pages); title « Guide » (no longer « Guide des auteurs »).
- Modify: `content/guide/{fr,en}/comment-ca-marche.md` / `how-it-works.md` — remove « Connecter Anki à votre compte », « Suivre un deck depuis le site » and « une page d'installation en un clic arrive bientôt »; a link to the learner page instead.
- Test: `tests/guide.test.ts`, `tests/e2e/guide.spec.ts`

**Interfaces:**
- Produces: `learnerGuideSlug: Record<Locale, string>` (used by task 6).

- [ ] **Step 1:** test `guide: the learner page comes first and the home lists « Pour apprendre » then « Pour publier »`; test `guide: no « arrive bientôt » in any page`.
- [ ] **Step 2:** FAIL → write the pages → PASS; guide e2e green.
- [ ] **Step 3:** commit `docs(guide): a learner guide, apart from the authors' one`.

### Task 8 (hub): account page and a single navigation

**Files:**
- Modify: `src/modules/decks/adapters/payload/account-deletion.ts:24` (`accountLinks`) — order: « Mes decks suivis », « Appareils connectés », « Espace auteur » (formerly « Mes decks »).
- Modify: `src/modules/accounts/messages.ts:46` — `signOutEverywhere`: « Fermer toutes mes sessions web » (en: "Sign out of every browser"); help: « Vos Anki connectés restent connectés : gérez-les dans Appareils connectés. »
- Modify: `src/modules/accounts/ui/AccountPage.tsx` + `src/modules/decks/ui/AuthorShell.tsx` — the account page is rendered in the same shell as the author space (sidebar); identical labels everywhere: « Decks suivis », « Appareils connectés », « Espace auteur », « Compte », « Guide ». The shell lives in `accounts` (generic) and the modules add their links to it through `accountLinks` (no import of `decks` in `accounts`).
- Test: `tests/accounts.ui.test.tsx`, `tests/decks.ui.test.tsx`, `tests/architecture.test.ts` (stays green)

- [ ] **Step 1:** tests: the account page has a « Pages de votre compte » `navigation` whose links are in the order above; the button is called « Fermer toutes mes sessions web »; the author space shows the same navigation (same labels).
- [ ] **Step 2:** FAIL → implement → PASS; `pnpm test:unit` and accounts e2e green.
- [ ] **Step 3:** commit `feat(account): one navigation for every account page; followed decks first`.

### Task 9 (hub): author space — status and token dialog

**Files:**
- Modify: `src/modules/decks/messages.ts` — `status.awaitingFirstVersion`: « En attente de la première version » (en: "Waiting for a first version").
- Modify: `src/modules/decks/ui/AuthorDecksView.tsx:125` (`Status`) and `AuthorDeckView.tsx:84` — a `pending` deck with no version received shows this status; help text « Publiez une première version depuis votre dépôt : elle sera ensuite relue avant d'apparaître dans le catalogue. »
- Modify: `src/modules/decks/ui/AuthorDecksView.tsx`, `NewDeckForm.tsx`, `TokenReveal.tsx`, `TokenPanel.tsx` — « + Nouveau deck » opens a `Dialog` (task 3) with the form; after creation, the same dialog shows the token (`CopyField`) with the warning « Copiez ce jeton maintenant : il ne sera plus affiché. Perdu ? Régénérez-le depuis la page du deck. » and a « J'ai copié le jeton » button that closes it. « Régénérer le jeton » opens the same display in a `Dialog`. The permanent form at the bottom of the page goes away.
- Test: `tests/decks.ui.test.tsx`, `tests/e2e/decks-author.spec.ts`

- [ ] **Step 1:** rendering tests: status « En attente de la première version » for a deck with no version; « En attente de validation » as soon as a version is received.
- [ ] **Step 2:** e2e: « + Nouveau deck » → dialog → identifier → « Créer le deck » → the `enk_` token is visible in the dialog → « J'ai copié le jeton » → dialog closed, token absent from the page; reload: token still absent.
- [ ] **Step 3:** FAIL → implement → PASS; `pnpm test --group=browser` green.
- [ ] **Step 4:** commit `feat(author): token shown once in a dialog; « En attente de la première version »`.

### Task 10 (hub): legal texts and terms of use

**Files:**
- Modify: `src/core/i18n/legal.ts` — `terms` key: labels « Conditions d'utilisation » / "Terms of use", slugs `conditions-d-utilisation` / `terms-of-use`; permanent redirect of the old slugs (`next.config.mjs` `redirects`).
- Create: `src/site/legal-texts.ts` — fr/en texts (legal notice, terms of use, privacy) of a free hub: publisher, host (VPS), magic-link accounts, data processed (email, connected Anki devices, follows, technical logs), retention periods, GDPR rights, authors' content under their licences, moderation and removal, contact `bonjour@engrami.app`. Identity values provided by the owner (see "Owner inputs").
- Create: `src/migrations/<date>_legal_texts.ts` — replaces the content of the legal pages **only** if it is still equal to the sample text of `legal-placeholders.ts` (comparing the raw text); otherwise touches nothing.
- Test: `tests/legal.test.ts`, `tests/decks.integration.ts` or a new `tests/legal.integration.ts`

- [ ] **Step 1:** integration test `legal texts: the migration replaces untouched placeholders and leaves edited pages alone` (database with a placeholder → Engrami text; database with an edited text → unchanged).
- [ ] **Step 2:** test `legal: no bracketed placeholder ([…]) in the Engrami texts` and the redirect `/fr/conditions-generales-de-vente` → `/fr/conditions-d-utilisation` (308).
- [ ] **Step 3:** FAIL → implement → PASS; full `pnpm test` green (migration included).
- [ ] **Step 4:** commit `feat(legal): Engrami's legal texts and terms of use`.

### Task 11 (engrami + owner): installable add-on

**Files:**
- Modify: `engrami/.github/workflows/addon.yml` — on an `addon-v*` tag, publish a GitHub release with `engrami-<version>.ankiaddon` (an artifact already built by `scripts/package.py`).
- Modify: `engrami/addon/pyproject.toml` — version `1.0.0`; `addon/src/engrami_addon/config.json` — default `hub_url` `https://engrami.app`.
- Modify (hub): `src/modules/decks/ui/DeckView.tsx:16` `ADDON_URL` → the add-on's AnkiWeb page (provided by the owner); the learner guide gives the AnkiWeb **install code**.
- Test: `engrami/addon/tests/test_package.py` (the package holds `config.json` with `hub_url` = `https://engrami.app`).

- [ ] **Step 1:** package test; FAIL → implement → PASS (`uv run pytest -q`).
- [ ] **Step 2:** commit `feat(addon): 1.0.0 points to engrami.app; release package on tag`.
- [ ] **Step 3 (owner):** upload `engrami-1.0.0.ankiaddon` to AnkiWeb (a new « Engrami » listing, or an update of the Deck Manager listing 932198090) and share the address and the code.
- [ ] **Step 4:** put `ADDON_URL` and the code in the hub, commit `feat(decks): install the add-on from AnkiWeb`.

## Owner inputs (before tasks 10 and 11)

- Legal notice: publisher (name, or non-professional publisher status with only the host's contact details), contact email (proposed: `bonjour@engrami.app`), the VPS host (Hostinger? to confirm).
- AnkiWeb: publishing the add-on (the owner's account) — a new listing or taking over the Deck Manager listing.
- Opening: untick « Site en maintenance » once tasks 1 to 11 are live.

## Suggested order

Starter (1, 2) → hub (3, 4, 5, 6, 7, 8, 9) → owner inputs → hub (10) and add-on (11) → opening.
