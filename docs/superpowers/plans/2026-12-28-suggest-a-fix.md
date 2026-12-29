# Suggest a fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A signed-in learner proposes a fix to one field of one note from a deck's public page; the
hub opens an issue in the GitHub repository the author linked through the Engrami GitHub App.

**Architecture:** Pure domain modules (visible text, issue rendering, note index rows) under
`src/modules/decks/domain`; use cases behind ports in `application/` (GitHub, stores, limits,
clock); Payload collections, a raw-SQL note search table and a GitHub `fetch` adapter in
`adapters/`; pages and server actions in `ui/`, an admin panel in `admin/`. The feature is off when
the four `DECKS_GITHUB_APP_*` secrets are absent (preprod, local, tests other than the fake).

**Tech Stack:** Next.js 16 (read `node_modules/next/dist/docs/` before route or action code),
Payload 3 + Postgres, `node:test` + tsx, React Testing Library, Playwright, `parse5` (added as a
direct dependency; already in the lockfile at 8.1.1 through jsdom), `node:crypto` for the App JWT.

**Spec:** `docs/superpowers/specs/2026-12-28-suggest-a-fix-design.md`

## Global Constraints

- Code only in `src/modules/decks/**`, `src/site/**`, `site.config.json`, `src/migrations/**`,
  the site's tests and the files generated from them (`src/payload-types.ts`,
  `src/app/(payload)/admin/importMap.js`, `.github/workflows/*.yml` via the kit's secrets script).
  Kit files stay as shipped; nothing added to `customers`.
- No external deck named anywhere: fixtures use invented decks (`demo-deck`, `Capitales`…).
- Kit `Button`, `theme.css` tokens, 44 px controls; `tests/design-system-no-hand-values.test.ts`
  stays green.
- Preview sandbox and CSP unchanged (`tests/csp.test.ts`, `tests/site-csp-frames.test.ts` untouched).
- Secrets: `DECKS_GITHUB_APP_ID`, `DECKS_GITHUB_APP_CLIENT_ID`,
  `DECKS_GITHUB_APP_CLIENT_SECRET`, `DECKS_GITHUB_APP_PRIVATE_KEY` in
  `deploy.productionOnlySecrets` and `github.secrets`; App slug in `site.config.json`.
- Limits: 5 suggestions per hour and 20 per day per account; 30 per day per deck; 120 per hour in
  all (in memory). Text 10,000 characters; « Pourquoi ? » 1,000; display name 60; « Décrivez la
  correction » 2,000; search 20 results; link state 10 minutes, single use.
- Retention: customer link of a suggestion erased after 90 days; rows deleted after 1 year;
  account deletion erases the customer link at once and deletes the account's blocks.
- Never commit or push without the owner's explicit OK for that commit (`AGENTS.md`). Each "Commit"
  step below means: stage, show the diff summary, ask, and commit only on that OK. Author
  `Nayan Chauveau <47757645+NayanChauveau@users.noreply.github.com>`, no Claude trailer.
- Tests during work: `pnpm test:unit` and the concerned group (`pnpm test --group=<group>`) through
  `cd ~/Documents/projets-perso/plateforme-art-app && pnpm -s machine demander --tests`, with
  `TEST_SUITE_LOCK=off`, then `pnpm -s machine rendre --tests`. Full `pnpm test` once, before the PR.

## Review Focus

1. A field whose HTML holds an unclosed tag, a comment or `&nbsp;` runs: it must classify (plain,
   formatted or rich) without throwing → test in Task 1.
2. Learner text containing ```` ``` ```` runs, `@user`, `![x](http://…)` or `<img>`: the issue must
   render all of it inert → test in Task 2.
3. A deck whose edition's latest version changes between the search and the send (a guid gone or
   a field renamed): send refuses with `note_changed`, the learner's text is kept → test in Task 6.
4. GitHub answering 401/403/404/410/5xx or timing out: links marked broken only on 404 (installation
   or repository) and 410 (issues disabled), never on 5xx or a timeout → test in Task 4 and Task 6.
5. The callback reached twice with the same `state` (reload, back button): the second use is
   refused without touching the existing link → test in Task 5.

---

### Task 1: Visible text

**Files:**
- Create: `src/modules/decks/domain/visible-text.ts`
- Modify: `package.json` (`parse5` in dependencies, exact `8.1.1`), `pnpm-lock.yaml`
- Test: `tests/decks.visible-text.test.ts`

**Interfaces:**
- Produces:
  - `type FieldText = { kind: 'plain' | 'formatted'; text: string; media: readonly string[] } | { kind: 'rich' }`
  - `visibleText(html: string): FieldText` — `media` lists the `src` of each `<img>` in order.
  - `type Proposal = { ok: true; html: string | null } | { ok: false; error: 'unknown_media' | 'empty' | 'unchanged' | 'too_long' }`
  - `proposeHtml(original: string, text: string): Proposal` — `html: null` means "apply by hand".
  - `MAX_FIELD_TEXT = 10_000`

- [ ] **Step 1: Write the failing tests** (`node:test`, `assert/strict`):
  - `visibleText('Paris<br>France')` → `{ kind: 'plain', text: 'Paris\nFrance', media: [] }`;
    `'<div>a</div><div>b</div>'` → text `'a\nb'`; `'a&nbsp;&amp;&nbsp;b'` → `'a & b'`; three
    `<br>` in a row → at most one blank line.
  - `'<b>Paris</b> est la capitale'` → `kind: 'formatted'`, text `'Paris est la capitale'`.
  - `'<img src="carte.png"> Lyon'` → text `'[image: carte.png] Lyon'`, media `['carte.png']`;
    `'[sound:a.mp3]'`, `'{{c1::Paris::capitale}}'`, `'\\(x^2\\)'` stay as is, `kind: 'plain'`.
  - Each of `<ul><li>a</li></ul>`, `<table>`, `<ruby>`, `<h2>`, `<pre>`, `<script>`, `<!-- c -->`,
    and a 10,001-character text → `{ kind: 'rich' }`. `'<b>a'` (unclosed) and `'a < b'` do not throw.
  - `proposeHtml('Paris<br>France', 'Paris\nFrance!')` → `{ ok: true, html: 'Paris<br>France!' }`;
    text with `<`/`&` comes out escaped; `'[image: carte.png] Lyon'` → `'<img src="carte.png"> Lyon'`
    (the original tag string, kept byte for byte); `'[image: autre.png]'` → `unknown_media`.
  - Formatted: `proposeHtml('<b>Paris</b> est la capitale', 'Paris est la capitole')` →
    `'<b>Paris</b> est la capitole'`; a change spanning the `</b>` boundary (new text
    `'Lyon la capitale'`, replacing `Paris est`) → `{ ok: true, html: null }`.
  - `proposeHtml(x, visibleText(x).text)` → `unchanged`; `'  \n '` → `empty`; 10,001 chars → `too_long`.
- [ ] **Step 2: Run** `node --import tsx --test tests/decks.visible-text.test.ts` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** with `parse5.parseFragment` and a walk over the tree. Allowed elements:
  `br div p b strong i em u s sup sub span font a img`; anything else, comments included, is rich.
  Keep, per text node, its `[start, end)` in the visible text and its source offsets
  (`sourceCodeLocationInfo: true`). Formatted rewrite: common prefix and suffix of old and new
  text give one changed span; if it lies inside one text node (an insertion at a node boundary
  belongs to the node on its left), replace that node's source slice with the escaped new run;
  otherwise `html: null`. Plain rewrite: rebuild from the text, `\n` → `<br>`, tokens → original tags.
- [ ] **Step 4: Run** the same command — Expected: PASS. `pnpm test:unit` stays green.
- [ ] **Step 5: Commit** (after the owner's OK): `feat(decks): visible text of a note field`

### Task 2: Suggestion domain and the issue

**Files:**
- Create: `src/modules/decks/domain/card-suggestion.ts`
- Test: `tests/decks.card-suggestion.test.ts`

**Interfaces:**
- Consumes: `FieldText`, `Proposal` (Task 1).
- Produces:
  - `type SuggestionInput = { edition: string; guid: string; field: string; text?: string; described?: string; why?: string; name?: string; locale: 'fr' | 'en' }`
  - `type SuggestionRefusal = 'invalid' | 'unknown_media' | 'empty' | 'unchanged' | 'too_long'`
  - `checkSuggestion(input: SuggestionInput, field: FieldText, stored: string): { ok: true; proposal: string | null } | { ok: false; error: SuggestionRefusal }`
    — `described` required (≤ 2,000) for a rich field and refused otherwise; `text` the reverse.
  - `type IssueFacts = { deckName: string; deckUrl: string; edition: string; version: string; guid: string; notetype: string; field: string; firstField: string; stored: string; currentText: string | null; proposedText: string | null; proposedHtml: string | null; described: string | null; why: string | null; name: string | null; reportUrl: string; locale: 'fr' | 'en' }`
  - `renderIssue(facts: IssueFacts): { title: string; body: string }`
  - `fence(text: string, info?: string): string` — fence one backtick longer than the longest run
    in `text`, at least three.
  - `SUGGESTION_LABEL = 'engrami-suggestion'`

- [ ] **Step 1: Write the failing tests**:
  - `fence('a ``` b')` starts with ```` ```` ```` (four); `fence('x', 'diff')` → ```` ```diff\nx\n``` ````.
  - French title: `` `Correction suggérée · Verso · ${first 50 chars of firstField as visible text}` ``;
    English: `Suggested fix · …`.
  - Body contains, in order, the headings « Valeur stockée », « Texte actuel », « Texte proposé »,
    a `diff` fence with `-`/`+` lines of the changed lines only, then « HTML proposé » or the exact
    line « À reporter à la main : la mise en forme de ce champ ne permet pas de proposer le HTML ».
  - Rich: « Valeur stockée » and « Correction décrite », no « Texte proposé ».
  - Who line: no name → « Suggestion d'un apprenant sur engrami.app »; name `Ana @bob` → the name
    appears only inside inline code with backticks stripped.
  - Learner text `@octocat ![x](https://e.x/i.png) <img src=x>` appears only inside fences:
    assert every occurrence of `@octocat` in `body` lies between fence lines.
  - Footer contains `reportUrl` and « Signaler un abus ». No e-mail or account id field exists in `IssueFacts`.
  - `checkSuggestion` with a rich field and `text` → `invalid`; a 2,001-char `described` → `too_long`.
- [ ] **Step 2: Run** `node --import tsx --test tests/decks.card-suggestion.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `checkSuggestion`, `renderIssue` and `fence` in `card-suggestion.ts`.
  The line diff takes the common leading and trailing lines and prints the middle as `-` then `+`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** (after OK): `feat(decks): suggestion checks and issue rendering`

### Task 3: Note search index

**Files:**
- Create: `src/modules/decks/domain/note-index.ts`, `src/modules/decks/application/note-search.ts`,
  `src/modules/decks/adapters/payload/note-search-store.ts`,
  `src/migrations/20261231_000000_note_search.ts`
- Modify: `src/modules/decks/application/publish.ts` (`NewVersion.notes`), `adapters/payload/publish-store.ts`
  (`record` replaces the edition's rows in its transaction), `src/modules/decks/module.ts` (backfill
  task `decks-note-search-backfill`, queued by the migration as the catalogue rebuild is),
  `src/migrations/index.ts`, `tests/site-suite.mjs` (database group)
- Test: `tests/decks.note-index.test.ts`, `tests/decks.note-search.integration.ts`

**Interfaces:**
- Produces:
  - `type IndexedNote = { guid: string; notetype: string; fields: readonly { name: string; text: string }[] }`
    (`text` = `foldSearch(visibleText(html).text)` for plain/formatted, the HTML-stripped text for rich)
  - `noteIndexOf(deckJson: unknown): IndexedNote[]` — field order of the notetype; notes without
    a guid skipped.
  - `interface NoteSearchStore { replace(edition: RecordId, notes: IndexedNote[], db?: unknown): Promise<void>; search(edition: RecordId, query: string, limit: number): Promise<{ guid: string; label: string }[]> }`
  - `NOTE_SEARCH_LIMIT = 20`; table `decks_note_search(edition int, guid text, notetype text, search text, label text, primary key (edition, guid))`
    with a `pg_trgm` GIN index on `search` if the extension is already used by the catalogue
    migration, else `to_tsvector('simple', search)` (check `20261228_000100` and follow it).
- [ ] **Step 1: Failing unit tests**: `noteIndexOf` on a two-notetype fixture keeps field order,
  folds `Être` → `etre`, skips a note without guid; `label` is the first field's visible text,
  cut to 80 characters.
- [ ] **Step 2: Run** `node --import tsx --test tests/decks.note-index.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `noteIndexOf`; then the migration (table and index, and queue the
  backfill), the store, and the publish wiring (`record` calls `replace` in the same transaction).
- [ ] **Step 4: Integration test** `decks.note-search.integration.ts`: publish two versions of
  one edition (the test helpers of `decks.integration.ts`), assert only the second version's
  notes are found; search `capitale` finds `Capitale` with an accent fold; 25 matches → 20; the
  backfill task fills an edition recorded before the table existed (insert a version, delete its
  rows, run the task). Add the file to the database group.
- [ ] **Step 5: Run** `pnpm test --group=database` (through the machine lock) — Expected: PASS;
  the schema check of migrations passes (no pending migration).
- [ ] **Step 6: Commit** (after OK): `feat(decks): note search index of each edition`

### Task 4: GitHub adapter

**Files:**
- Create: `src/modules/decks/application/github.ts` (ports), `src/modules/decks/adapters/github/app.ts`,
  `src/modules/decks/adapters/github/fake.ts`
- Test: `tests/decks.github.test.ts`

**Interfaces:**
- Produces (in `application/github.ts`):
  - `type GitHubFailure = 'gone' | 'issues_disabled' | 'unavailable'`
  - `interface GitHubIssues { createIssue(link: { installation: number; repositoryId: number; owner: string; name: string }, issue: { title: string; body: string; label: string }): Promise<{ ok: true; number: number; url: string; owner: string; name: string } | { ok: false; error: GitHubFailure }> }`
  - `interface GitHubLinking { installUrl(state: string): string; oauthUrl(state: string): string; userRepositories(code: string, installation: number): Promise<{ ok: true; repositories: { id: number; owner: string; name: string; admin: boolean }[] } | { ok: false; error: 'denied' | 'unavailable' }> }`
  - `githubConfig(env: NodeJS.ProcessEnv): GitHubConfig | null` — null unless all four secrets are set.
- Produces (adapter): `githubApp(config: GitHubConfig, fetchImpl?: typeof fetch): GitHubIssues & GitHubLinking`;
  `fakeGitHub(): GitHubIssues & GitHubLinking & { issues: …; set(…) }` for tests and e2e.
- [ ] **Step 1: Failing tests** with a stubbed `fetch`:
  - The JWT is RS256 with `iss` = App id, `iat` 60 s in the past, `exp` ≤ 10 minutes (verify
    with a test key pair from `crypto.generateKeyPairSync`).
  - `createIssue` asks `POST /app/installations/{id}/access_tokens` with
    `{ repository_ids: [id], permissions: { issues: 'write' } }`, then `POST /repos/{owner}/{name}/issues`
    with the label; returns the `owner`/`name` from the response (renames).
  - A label failure (422 on labels) still returns `ok: true`.
  - 404 on the token or the issue → `gone`; 410 → `issues_disabled`; 401, 403, 5xx, and a request
    over 10 s (`AbortSignal.timeout`) → `unavailable`.
  - `userRepositories` exchanges `code`, requires the installation in `GET /user/installations`
    (else `denied`), lists `GET /user/installations/{id}/repositories` and maps
    `permissions.admin`.
  - `githubConfig({})` → null; with the four set → the config (private key `\n` escapes restored).
- [ ] **Step 2: Run** `node --import tsx --test tests/decks.github.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the ports, the adapter (headers `Accept: application/vnd.github+json`,
  `X-GitHub-Api-Version: 2022-11-28`) and the fake.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** (after OK): `feat(decks): GitHub App adapter for issues and linking`

### Task 5: Linking a deck to its repository

**Files:**
- Create: `src/modules/decks/application/github-links.ts`,
  `src/modules/decks/adapters/payload/DeckGithubLinks.ts`, `adapters/payload/GithubLinkStates.ts`,
  `adapters/payload/github-links-store.ts`, `src/modules/decks/adapters/http/github-routes.ts`
  (route `/api/decks/github/callback`), `src/modules/decks/ui/SuggestionsLinkSection.tsx`,
  `src/modules/decks/ui/RepositoryPicker.tsx`, `src/migrations/20261231_000100_github_links.ts`
- Modify: `ui/AuthorDeckView.tsx`, `ui/AuthorDecksView.tsx` (unlinked mark), `ui/actions.ts`,
  `module.ts`, `composition.ts`, `messages.ts`, `src/payload-types.ts` (generated)
- Test: `tests/decks.github-links.test.ts`, `tests/decks.github-links.integration.ts`,
  `tests/decks.github-links.ui.test.tsx`

**Interfaces:**
- Consumes: `GitHubLinking` (Task 4).
- Produces:
  - `type DeckLink = { deck: RecordId; installation: number; repositoryId: number; owner: string; name: string; broken: null | 'uninstalled' | 'issues_disabled' }`
  - `interface GithubLinksStore { forDeck(deck): Promise<DeckLink | null>; save(link: Omit<DeckLink,'broken'> & { linkedBy: RecordId; at: Date }): Promise<void>; remove(deck): Promise<void>; markBroken(deck, reason): Promise<void>; refreshName(deck, owner, name): Promise<void>; newState(customer, deck, at): Promise<string>; takeState(state, customer, at): Promise<RecordId | null> }`
  - `githubLinks(deps)` use cases: `start(customer, deck)` → install URL (or `oauth`), refused
    unless the customer is the deck's author; `callback(customer, { code, installation, state })`
    → `{ linked: DeckLink } | { pick: { deck; repositories } } | { error: 'state' | 'denied' | 'no_admin_repository' | 'unavailable' }`;
    `pick(customer, deck, repositoryId, token)`; `unlink(customer, deck)`.
- [ ] **Step 1: Failing unit tests** (in-memory store, `fakeGitHub`): state single use and
  10-minute expiry (Review Focus 5); a state of another customer refused; only `admin: true`
  repositories offered; none → `no_admin_repository`; one → linked; several → pick, and `pick`
  refuses a repository not in the list; a non-author `start` refused; `unlink` deletes.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** the use cases, collections (admin-read only, `create/update: never`,
  as `DeckReports`), the store, the migration (generate with `pnpm db:migrate:create`, then check
  the SQL), the callback route (signed-in customer from the visitor session; redirects to the
  author deck page with a result flag), the author section (texts of spec: « Recevez les
  corrections des apprenants en issues GitHub », « Recevoir les corrections », « J'ai déjà installé
  l'App », « Ne plus recevoir les corrections », « Relier à nouveau »), and the picker. The pending
  pick is kept server-side with the state row (repositories listed), never in the URL.
  The section renders nothing when `githubConfig` is null.
- [ ] **Step 4: Integration and UI tests**: collections and the store against Postgres (unique
  deck, cascade on deck deletion); the section shows each state (unlinked, linked, broken).
- [ ] **Step 5: Run** unit, `--group=database` and the UI test — Expected: PASS.
- [ ] **Step 6: Commit** (after OK): `feat(decks): link a deck to its GitHub repository`

### Task 6: Sending a suggestion, limits and blocks

**Files:**
- Create: `src/modules/decks/application/card-suggestions.ts`,
  `adapters/payload/CardSuggestions.ts`, `adapters/payload/SuggestionBlocks.ts`,
  `adapters/payload/card-suggestions-store.ts`, `src/migrations/20261231_000200_card_suggestions.ts`
- Modify: `composition.ts` (limiter `CARD_SUGGESTION_TOTAL = { limit: 120, windowMs: 3_600_000 }`),
  `module.ts` (daily purge task `decks-suggestions-purge`), `adapters/payload/account-deletion.ts`
- Test: `tests/decks.card-suggestions.test.ts`, `tests/decks.card-suggestions.integration.ts`

**Interfaces:**
- Consumes: Tasks 1–5 (`checkSuggestion`, `renderIssue`, `NoteSearchStore`, `GitHubIssues`, `GithubLinksStore`).
- Produces:
  - `cardSuggestions(deps)`: `note(deckRef, edition, guid)` → the note's notetype, fields as
    `FieldText` and stored HTML, or null; `search(deckRef, edition, query)`;
    `send(customer: RecordId, deckRef: { handle: string; deckId: string }, input: SuggestionInput)`
    → `{ ok: true; issueUrl: string } | { ok: false; error: SuggestionRefusal | 'not_found' | 'not_linked' | 'blocked' | 'rate_limited' | 'note_changed' | 'unavailable' }`;
    `report(id, token, note)`; `dismiss(id)`; `block(customer, reason)`; `purge(now)`.
  - `CARD_SUGGESTION_LIMITS = { perHour: 5, perDay: 20, perDeckPerDay: 30 }`
  - Stored row: deck, edition, version, guid, field, customer (nullable), createdAt, issueNumber,
    issueUrl, reportTokenHash, reportedAt, reportNote, settledAt, outcome. No learner text.
- [ ] **Step 1: Failing unit tests**: the 6th send in an hour → `rate_limited`, the 21st in a day,
  the 31st on a deck; a blocked account → `blocked`; unpublished or hidden deck → `not_found`;
  no or broken link → `not_linked`; guid absent from the latest version or field renamed →
  `note_changed` (Review Focus 3); GitHub `gone` marks the link `uninstalled` and returns
  `not_linked`; `issues_disabled` marks it; `unavailable` (5xx, timeout) leaves the link and stores
  nothing (Review Focus 4); success stores the row, refreshes the repository name, and the issue
  body holds the report URL with a token whose hash only is stored; `report` with a wrong token
  refused; purge erases customer after 90 days and rows after 1 year.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** the use case, collections, store (counts by SQL on `createdAt`),
  migration, purge task, and account deletion (`customer` set null on its suggestions, its block
  rows deleted).
- [ ] **Step 4: Integration test** against Postgres: limits counted across two use-case instances
  (a restart), purge, account deletion. Add to the database group.
- [ ] **Step 5: Run** unit and `--group=database` — Expected: PASS.
- [ ] **Step 6: Commit** (after OK): `feat(decks): send a card suggestion as a GitHub issue`

### Task 7: The suggestion page and the deck page button

**Files:**
- Create: `src/modules/decks/ui/SuggestFixPage.tsx`, `ui/SuggestFixView.tsx`, `ui/NoteSearch.tsx`,
  `ui/SuggestFixForm.tsx`, `ui/suggest-fix-forms.ts`, the route file under
  `src/app/(frontend)/[locale]/d/[handle]/[deckId]/corriger/page.tsx` (follow how `DeckPage` is routed;
  add it to `module.ts` `routes`)
- Modify: `ui/DeckView.tsx` (prop `suggest?: { href: string }`, rendered under the carousel),
  `ui/DeckPage.tsx`, `ui/actions.ts`, `catalogue-messages.ts`, `paths.ts`
  (`suggestFixPath(locale, handle, deckId, edition, guid?)`), `acces-routes.json` if it lists pages
- Test: `tests/decks.suggest-fix.ui.test.tsx`, `tests/decks.page.ui.test.tsx`

**Interfaces:**
- Consumes: `cardSuggestions` (Task 6), the existing preview renderer used by `PreviewCarousel`.
- Produces: `suggestFixPath`; server actions `searchNotes(deck, edition, query)` and
  `sendSuggestion(deck, input)`.
- [ ] **Step 1: Failing UI tests**: the button shows only with `suggest`; signed-out visit
  redirects to sign-in with the return path (as other account pages do); search shows up to 20
  labelled results; picking a note shows its fields and the preview; a plain field opens the
  textarea filled with the visible text; a rich field shows « Décrivez la correction »; a refusal
  keeps every typed value and shows the message; success shows « Merci ! L'auteur a reçu votre
  correction » and the issue link; `?note=` unknown → search with a notice; controls 44 px.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** with the kit `Button`, `theme.css` tokens and the existing form helpers
  (`deck-report-forms.ts` as the model). The preview is the existing sandboxed renderer, unchanged.
- [ ] **Step 4: Run** UI tests, `pnpm test:unit`, and the hand-value counter — Expected: PASS.
- [ ] **Step 5: Commit** (after OK): `feat(decks): suggest a fix from a deck page`

### Task 8: Abuse reports and the admin panel

**Files:**
- Create: `src/modules/decks/ui/SuggestionReportPage.tsx` (route `/{locale}/suggestions/signaler/[id]`),
  `admin/ReportedSuggestions.tsx`, `admin/ReportedSuggestionList.tsx`,
  `adapters/email/suggestion-report-notice.ts`, `adapters/payload/card-suggestions-endpoints.ts`
- Modify: `module.ts` (admin view next to « Decks signalés »), `src/app/(payload)/admin/importMap.js`
  (generated), `messages.ts`
- Test: `tests/decks.suggestion-reports.ui.test.tsx`, additions to `decks.card-suggestions.integration.ts`

**Interfaces:**
- Consumes: `report`, `dismiss`, `block` (Task 6).
- [ ] **Step 1: Failing tests**: the report page with a valid token accepts an optional note
  (1,000 chars) and thanks; a wrong token shows a neutral « Lien invalide »; a second report of the
  same suggestion is accepted silently; the admin list shows deck, issue link, the account's
  suggestion count; « Bloquer » requires a reason and blocks; « Ignorer » settles; the editor
  e-mail holds no learner data.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** following `ReportedDecks`/`ReportedDeckList` and `deck-report-notice.ts`.
- [ ] **Step 4: Run** UI and `--group=database` — Expected: PASS.
- [ ] **Step 5: Commit** (after OK): `feat(decks): report an abusive suggestion, block an account`

### Task 9: Configuration, legal texts, end to end

**Files:**
- Modify: `site.config.json` (`deploy.productionOnlySecrets`, `github.secrets`, `decks.githubApp.slug`
  — slug value given by the owner; placeholder `engrami` until then), `.github/workflows/*.yml`
  (regenerated by the kit's `scripts/workflow-secrets.mjs`), the decks module's `secrets`,
  `src/site/legal-texts.ts` and a migration `20261231_000300_legal_texts_suggestions.ts` (as
  `20261230_000100_legal_texts_reports.ts`), `docs/moderation.md`, `tests/e2e/support.ts`
  (fake GitHub switched on by the test environment only)
- Create: `tests/e2e/suggest-fix.spec.ts`
- Test: `tests/legal-texts.test.ts`, `tests/workflow-secrets.test.ts`, `tests/github-secrets.test.ts`

- [ ] **Step 1: Failing tests**: legal texts mention the suggestion data (account link kept 90 days,
  rows one year, nothing of the learner published but the name they type) in French and English;
  the secrets tests see the four names as production only; e2e: an author links a deck through
  the fake GitHub, a learner finds a note by searching, edits the text and sends, the fake holds one
  issue whose body has the proposed text; an unlinked deck has no button; axe passes on the
  suggestion page; no overflow at 390 px.
- [ ] **Step 2: Run** the concerned groups — Expected: FAIL.
- [ ] **Step 3: Implement** the configuration, the regenerated workflows, the legal texts and their
  migration, the moderation doc section, the e2e support switch (never reachable in production: the
  fake is selected only when `githubConfig` is null **and** the test environment flag is set).
- [ ] **Step 4: Run** `pnpm test:unit`, the concerned groups, then the full `pnpm test` once
  (through the machine lock) — Expected: PASS.
- [ ] **Step 5: Commit** (after OK): `feat(decks): suggest a fix — configuration, legal texts, e2e`

### Task 10: Pull request

- [ ] **Step 1:** With the owner's OK to push, push the branch and open a PR on
  `NayanChauveau/engrami-hub` titled `feat(decks): suggest a fix on a card, sent as a GitHub issue`,
  body: summary, the owner's steps of the spec, test results; no Claude trailer.
- [ ] **Step 2:** CI green. Merge only after the owner's OK.
