# Keep decks on account deletion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deleting an account no longer hides its decks. Their publication tokens are still revoked, the `account_deleted` approval rule goes, the views mark the handle « (compte supprimé) », and the legal texts say so.

**Architecture:** The account-deletion use case only revokes the decks' tokens, through one SQL `UPDATE` in the store. The review rule and the `Decks` collection hook stop looking at the author's account. The catalogue store and the deck page's access check already read the author's `customer`. They now pass `authorDeleted` up to the cards and the deck header, which reuse the reviews' `deleted` message. The legal texts become a version history (`earlierLegalTexts`), and a data migration upgrades pages that still hold an earlier version.

**Tech Stack:** Next.js 16, Payload 3 (postgres adapter, drizzle `sql`), React server components, `node:test` + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-24-keep-decks-on-account-deletion-design.md`

## Global Constraints

- Commits (AGENTS.md): no commit and no push without the owner's explicit yes for that action. A yes to commit is not a yes to push. Every "Commit" step below means: stage the files, show the message, and stop. The controller asks the owner. Branch `feat/keep-decks-on-account-deletion`, worktree `/Users/nayanchauveau/Documents/projets-perso/deckdock-hub-keep-decks`. Never touch `/Users/nayanchauveau/Documents/projets-perso/deckdock-hub`.
- Tests while working: `pnpm test:unit`, single files with `node --import tsx --test <file>`, and the affected group (`pnpm test --group=database|web`). **The full `pnpm test` runs once, at the end** (Task 5).
- `tests/no-manon-data.test.ts` (part of `pnpm test:unit`): no text, comment, fixture or test value names another site.
- Migrations: Payload runs migration files in file-name order. The new legal migration is `src/migrations/20261226_000000_legal_texts_kept_decks.ts`. It sorts after `20261224_235900_legal_texts_ratings` and after the deck statistics branch's `20261225_000000_deck_stats` / `20261225_000100_legal_texts_deck_stats`. Data only, no `.json` snapshot.
- The marker copy is the reviews' existing `catalogueMessages[locale].ratings.deleted`: « compte supprimé » / « account deleted », shown as « (compte supprimé) », muted (`text-muted-foreground`), as `RatingsSection.tsx` does. No new message.
- Terms version: the terms text changes, so `LEGAL_TEXTS_VERSION` becomes `'2026-12-26'` (same day as the migration). This is a planner's choice, so tell the owner about it.
- Every visible text exists in FR and EN.
- The deck statistics branch (`feat/deck-stats`, plan `docs/superpowers/plans/2026-12-24-deck-stats.md` on that branch) also edits `src/site/legal-texts.ts` (its Task 8, same history shape as Task 4 here), `catalogue-store.ts` `search`, `CatalogueDeckCard.tsx` and the `DeckView.tsx` header meta line. Whichever branch merges second rebases as described in Task 4, "Rebase step". The other files only need ordinary conflict resolution: keep both additions.

## Review Focus

- **A pending deck of a deleted account**: the author can no longer see its page, because no viewer matches `customerId: null`. An administrator still sees it and can approve it, from the panel or from the admin form (`Decks` hook). Test in Task 1 (integration, both paths).
- **The old publication token after deletion**: `deckForToken` returns `null`, and `POST /api/publish/<edition>` with it is refused. Nothing can ever publish under the handle again. Tests in Tasks 1 and 2.
- **The handle is not reusable**: `chooseHandle` of another customer with the deleted account's handle still gives `handle_taken`. Test in Task 1 (unit and integration, kept from the old tests).
- **A deck hidden by moderation, then its author deletes the account**: it stays hidden, with its own reason (not overwritten). An administrator can still restore it. Test in Task 1 (unit).
- **A database still holding the 2026-11-30 texts** (fresh database, or a production that has not yet run `20261224_235900`): one run of the function takes every page straight to the current texts. A page that already holds the current texts, or that was edited by hand, is left alone. Tests in Task 4.

---

### Task 1: Account deletion revokes tokens and hides nothing

**Files:**
- Modify: `src/modules/decks/domain/review.ts` (drop `ACCOUNT_DELETED_REASON`, `account_deleted`, the `accountDeleted` input and their doc comments)
- Modify: `src/modules/decks/domain/errors.ts` (drop `'account_deleted'` from `DecksErrorCode`)
- Modify: `src/modules/decks/application/review.ts` (`review()` no longer reads the author; `retireAccountDecks` → `revokeAccountDeckTokens`)
- Modify: `src/modules/decks/application/ports.ts` (`retireDecksOfAuthor` → `revokeDeckTokensOfAuthor`)
- Modify: `src/modules/decks/adapters/payload/store.ts:196-213` (the SQL)
- Modify: `src/modules/decks/adapters/payload/Decks.ts` (remove `accountDeleted()` and its call, plus the now-unused `PayloadRequest` import; fix the `reviewRules` comment)
- Modify: `src/modules/decks/adapters/payload/review-messages.ts` (drop `account_deleted`)
- Modify: `src/modules/decks/adapters/payload/account-deletion.ts` (call and doc comment: decks stay as they are, tokens revoked, `authors` entry stays so the handle is never reused)
- Modify: `src/modules/decks/server.ts:43` (remove the `ACCOUNT_DELETED_REASON` export)
- Modify: `tests/support/in-memory-decks.ts:90-97`
- Modify: `README.md:198-201`, `deploy/OPERATIONS.md:96-99`
- Test: `tests/decks.review.test.ts`, `tests/decks.integration.ts:385-446`

**Interfaces:**
- Produces: `reviewDeck(current: { status: DeckStatus }, to: DeckStatus, reason: string | null): Result<{ status: DeckStatus; hiddenReason: string | null }, ReviewRefusal>` with `ReviewRefusal = 'transition_refused' | 'reason_required'`.
- Produces: `revokeAccountDeckTokens(deps: DecksDeps, customerId: RecordId): Promise<number>`, which returns how many decks had their token revoked (0 without a handle).
- Produces: `DecksStore.revokeDeckTokensOfAuthor(authorId: RecordId): Promise<number>`, one statement: `UPDATE decks SET token_hash = NULL, updated_at = now() WHERE author_id = ${authorId} RETURNING id`, on the same transaction session as today (keep the existing session lookup and its comment).

- [ ] **Step 1: Rewrite the unit tests** in `tests/decks.review.test.ts`:
  - drop the `accountDeleted` spread from the first test (`reviewDeck({ status: 'pending' }, 'approved', null)` etc.);
  - replace `'reviewDeck: a deck whose account was deleted is never approved again'` with `'approveDeck: a pending deck of a deleted account can be approved'`. Set it up with `chooseHandle(d, 1, 'alice')`, `createDeck(d, 1, 'verbs')`, `d.store.detachCustomer(1)`. Then `(await approveDeck(d, deck.id)).status === 'approved'`;
  - replace the `retireAccountDecks` test with `'revokeAccountDeckTokens revokes the tokens of the account’s decks and changes no status'`, with the same fixtures as today (a approved, b pending, c hidden with `'Doublon'`, bob's deck pending). Assert:
    - `revokeAccountDeckTokens(d, 1) === 3`;
    - statuses stay `approved` / `pending` / `hidden`, and c's `hiddenReason` stays `'Doublon'`;
    - `d.store.tokenHashOf(id) === null` for all three, and `deckByTokenHash(hash(token of c)) === null`;
    - bob's deck is untouched (still `pending`, token not null);
    - `revokeAccountDeckTokens(d, 3) === 0`;
    - after `d.store.detachCustomer(1)`: `approveDeck(d, b.id)` gives `approved`, `hideDeck(d, a.id, 'Retrait demandé')` gives `hidden`, `approveDeck(d, c.id)` gives `approved` (restored), and `code(chooseHandle(d, 4, 'alice')) === 'handle_taken'`.
- [ ] **Step 2: Run** `node --import tsx --test tests/decks.review.test.ts`. Expected: FAIL (`revokeAccountDeckTokens` not exported).
- [ ] **Step 3: Implement** the Interfaces above in the listed files. Rename the in-memory store's method too: it nulls `tokenHash` only.
- [ ] **Step 4: Rewrite the integration block** "Account deletion" in `tests/decks.integration.ts`:
  - after `deleteCustomer(…)`, carolA is `approved` and carolB is `pending`. `hiddenReason` is null on both and `tokenHash` is null on both. `deckForToken(payload, carolToken) === null`;
  - the author entry stays, detached (unchanged assertions), and `handle_taken` for dave (unchanged);
  - replace the `account_deleted` / admin-form assertions: `approveDeck(payload, carolB.id)` gives `approved`. Then, through the admin form, `payload.update({ collection: 'decks', id: carolA.id, data: { status: 'hidden', hiddenReason: 'Retrait demandé' }, user: admin, overrideAccess: false })` succeeds, and so does `data: { status: 'approved' }` after it;
  - dave deleted from the admin: his pending deck stays `pending`, token revoked;
  - drop the `ACCOUNT_DELETED_REASON` import, and change the last `console.log` to `'… suppression de compte (decks gardés, jetons révoqués).'`.
- [ ] **Step 5: Update the docs.** In `README.md` « Compte supprimé », say: deleting a visitor account (by the visitor, an administrator or the cleanup task) revokes its decks' tokens in the deletion's transaction. Its decks stay as they were: an approved deck stays in the catalogue and is served, a pending deck can still be approved. The handle stays reserved and is shown « (compte supprimé) ». Only an administrator removes a deck, by hiding it. In `deploy/OPERATIONS.md`, replace the two bullets with: a deck of a deleted account stays published under the marked handle, and its removal on request is **Masquer** with a reason; its token is revoked at the deletion and nobody can publish it again. Then `grep -rn "ACCOUNT_DELETED_REASON\|account_deleted\|retireAccountDecks\|retireDecksOfAuthor\|Compte supprimé" src tests README.md deploy`. The only hits allowed are `src/modules/accounts/messages.ts` (the « Compte supprimé » page title).
- [ ] **Step 6: Run** `pnpm test:unit`, then `pnpm test --group=database`. Expected: PASS.
- [ ] **Step 7: Commit** (stage and stop): `feat(decks): deleting an account keeps its decks, revokes their tokens`

### Task 2: « (compte supprimé) » on catalogue cards and recent decks

**Files:**
- Modify: `src/modules/decks/application/catalogue.ts` (`CatalogueEntry`, `CatalogueCard`, `cards()`)
- Modify: `src/modules/decks/adapters/payload/catalogue-store.ts` `search` (`latest` selects `a.customer_id IS NULL AS author_deleted`; `grouped` carries `bool_or(l.author_deleted) AS author_deleted`; the final `SELECT` returns it; the row maps to `authorDeleted: row.author_deleted === true`)
- Modify: `src/modules/decks/ui/components/CatalogueDeckCard.tsx` (`RecentDecks.tsx` uses this card, so it needs no change)
- Test: `tests/decks.catalogue.ui.test.tsx`, `tests/decks.preview.test.ts` (fixtures and one assertion), `tests/decks.catalogue.http.ts`

**Interfaces:**
- Produces: `CatalogueEntry.authorDeleted: boolean` and `CatalogueCard.authorDeleted: boolean`, meaning the author's account was deleted (`authors.customer` null). `cards()` copies it.
- Card meta: `` `${t.by} ${deck.handle}` `` followed, when `authorDeleted`, by `` ` (${catalogueMessages[locale].ratings.deleted})` ``. `DeckCard`'s `meta` line is already muted.

- [ ] **Step 1: Write the failing tests**:
  - `tests/decks.catalogue.ui.test.tsx`: add `authorDeleted: false` to `card()`. New test `'CatalogueDeckCard: a deleted author’s handle is marked « (compte supprimé) », in English too'`. It renders `card({ authorDeleted: true })` and reads the description the same way as the existing card test. Match `/par alice \(compte supprimé\)/` in FR and `/by alice \(account deleted\)/` in EN. Add `assert.doesNotMatch(…, /compte supprimé/)` to the existing `card()` test;
  - `tests/decks.preview.test.ts`: add `authorDeleted: false` to the `fakeStore` search entry. In `'catalogue: 20 per page…'`, assert `card.authorDeleted === false`;
  - `tests/decks.catalogue.http.ts`: add a block right before the final `console.log`, after every other assertion (so the existing counts and orders don't move):
    - `const oscar = await author('oscar', 'orphelin')`, then publish `catalogueDeck({ id: 'orphelin', edition: 'fr', version: 'v1', name: 'Deck orphelin' })` and `approveDeck`;
    - `payload.delete({ collection: 'customers', id: oscar.customerId, overrideAccess: true })`;
    - `get('/fr/decks?q=orphelin')` is 200 and includes `Deck orphelin` and `oscar (compte supprimé)`. `get('/en/decks?q=orphelin')` includes `oscar (account deleted)`. `get('/fr')` includes `Deck orphelin` and `(compte supprimé)`;
    - `get('/d/oscar/orphelin/index.json')` and `get('/d/oscar/orphelin/fr/deck.json')` are 200;
    - `POST /api/publish/fr` with `oscar.token` (a `v2` archive) answers 401, as a revoked token does in `tests/decks.http.ts:290-304`. Use a raw `fetch`, not the `publish()` helper, which asserts 200.
- [ ] **Step 2: Run** `node --import tsx --test tests/decks.catalogue.ui.test.tsx tests/decks.preview.test.ts`. Expected: FAIL (type error on `authorDeleted`, marker missing).
- [ ] **Step 3: Implement** the Interfaces above.
- [ ] **Step 4: Run** `pnpm test:unit`, then `pnpm test --group=web`. Expected: PASS. (The deck page assertions come in Task 3; this block checks the catalogue, home, serving and publish only.)
- [ ] **Step 5: Commit** (stage and stop): `feat(decks): mark a deleted author's handle on catalogue cards`

### Task 3: « (compte supprimé) » on the deck page

**Files:**
- Modify: `src/modules/decks/application/catalogue.ts` (`Access` `open` carries `authorDeleted: deck.customerId === null`; `DeckPageResult` `found` gets `authorDeleted: boolean`; `deckPage` fills it)
- Modify: `src/modules/decks/ui/DeckView.tsx:122-124` (header line)
- Test: `tests/decks.page.ui.test.tsx`, `tests/decks.preview.test.ts`, `tests/decks.catalogue.http.ts`

**Interfaces:**
- Consumes: `catalogueMessages[locale].ratings.deleted` (Task 2 uses it too).
- Produces: `DeckPageResult['found'].authorDeleted: boolean`.
- Header markup when `authorDeleted`: `{t.by} <strong className="font-semibold text-muted-foreground">{handle}</strong> <span>({deleted})</span>`. The surrounding `<p>` is already muted. Otherwise the markup stays as today.

- [ ] **Step 1: Write the failing tests**:
  - `tests/decks.page.ui.test.tsx`: add `authorDeleted: false` to `found()`. New test `'deck header: a deleted author’s handle is marked « (compte supprimé) », in English too'`. Render `found({}, { authorDeleted: true })`; the header text includes `par alice (compte supprimé)` (FR) and `by alice (account deleted)` (EN). The existing header test asserts no `compte supprimé`;
  - `tests/decks.preview.test.ts`: in `'deck page: approved for all, pending for its author only, hidden is gone'`, assert `authorDeleted === false` on the approved result. Add `'alice/orphan': { id: 4, status: 'approved', customerId: null }` to that test's store, and assert that its `deckPage` is `found` with `authorDeleted === true`;
  - `tests/decks.catalogue.http.ts`, in Task 2's block: `get('/fr/d/oscar/orphelin')` is 200 and includes `Deck orphelin` and `(compte supprimé)`. `get('/en/d/oscar/orphelin')` includes `(account deleted)`.
- [ ] **Step 2: Run** `node --import tsx --test tests/decks.page.ui.test.tsx tests/decks.preview.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces above.
- [ ] **Step 4: Run** `pnpm test:unit`, then `pnpm test --group=web`. Expected: PASS.
- [ ] **Step 5: Commit** (stage and stop): `feat(decks): mark a deleted author's handle on the deck page`

### Task 4: Legal texts, FR and EN

The reviews feature keeps one earlier version (`previousLegalTexts`, 2026-11-30) and the current one (`engramiLegalTexts`, 2026-12-24). Making the 2026-12-24 texts the only "previous" one would not be enough. A database that has not yet run `20261224_235900` must still have its 2026-11-30 pages recognised. So the earlier versions become a list. This is the same shape as the deck statistics plan's Task 8, so the two branches compose.

**Files:**
- Modify: `src/site/legal-texts.ts`
- Modify: `src/migrations/20261224_235900_legal_texts_ratings.ts` (its comment only: it loads whatever the current texts are)
- Create: `src/migrations/20261226_000000_legal_texts_kept_decks.ts`, the same as `20261224_235900_legal_texts_ratings.ts` (`up` calls `replacePlaceholderLegalPages(payload, req)` and logs; `down` logs and keeps the texts). Its comment: decks stay after account deletion, and the terms version moves to 2026-12-26.
- Modify: `src/migrations/index.ts` (import and entry last)
- Test: `tests/legal-texts.test.ts`

**Interfaces:**
- Produces, in `src/site/legal-texts.ts`:
  - `export const reviewsLegalTexts: LegalTexts`, the current `engramiLegalTexts` object renamed. Comment: « 2026-12-24: the 2026-11-30 texts plus the deck reviews ».
  - `export const keptDecksLegalTexts: LegalTexts`, which is `reviewsLegalTexts` with the four paragraphs below, inserted with `insertAfter`.
  - `export const earlierLegalTexts: readonly LegalTexts[] = [previousLegalTexts, reviewsLegalTexts]`, oldest first.
  - `export const engramiLegalTexts: LegalTexts = keptDecksLegalTexts`, always the newest. Callers (`public-site.integration.ts`, seed, tests) keep this name.
  - `LEGAL_TEXTS_VERSION = '2026-12-26'`.
  - `replacePlaceholderLegalPages(payload, req?)` keeps its name, signature and return value:
    - a page is "earlier" when its plain text equals the same page of **any** version in `earlierLegalTexts`;
    - `keepsTitle` compares with the title of the version it matched;
    - a matched page whose text equals the current text is skipped (the legal notice), as now.

Copy, inserted with `insertAfter(body, anchor, [paragraph])`. Keep the curly apostrophes and the quotes as written:
- FR terms, anchor `'L’auteur autorise Engrami'`:
  `` `Un deck publié reste disponible après la suppression du compte de son auteur, pour les personnes qui le suivent, sous son pseudo marqué « compte supprimé ». Son retrait peut être demandé à ${CONTACT}.` ``
- EN terms, anchor `'The author allows Engrami'`:
  `` `A published deck stays available after its author’s account is deleted, for the people who follow it, under the handle marked “account deleted”. Its removal can be asked for at ${CONTACT}.` ``
- FR privacy, anchor `'Un avis et une réponse restent publiés'`:
  `` `Votre pseudo et les decks que vous avez publiés restent après la suppression du compte, le pseudo marqué « compte supprimé », et leurs jetons de publication sont révoqués. Vous pouvez demander le retrait d’un deck à ${CONTACT}.` ``
- EN privacy, anchor `'A review and an answer stay published'`:
  `` `Your handle and the decks you published stay after the account is deleted, the handle marked “account deleted”, and their publish tokens are revoked. You can ask for a deck to be removed at ${CONTACT}.` ``

- [ ] **Step 1: Write the failing tests** in `tests/legal-texts.test.ts`:
  - replace the literal `'2026-12-24'` versions in the two existing replacement tests with `LEGAL_TEXTS_VERSION` (imported). The "2026-11-30 texts" test also finds `/compte supprimé/` in the written FR terms: one run takes the oldest texts straight to the current ones;
  - `'legal: decks stay after account deletion, in the terms and the privacy policy, FR and EN'`: in `engramiLegalTexts`, match FR terms `/reste disponible après la suppression du compte/` and `/compte supprimé/`, FR privacy `/Votre pseudo et les decks que vous avez publiés restent/`, EN terms `/stays available after its author’s account is deleted/` and `/account deleted/`, EN privacy `/Your handle and the decks you published stay/`. Every one of the four also matches `/bonjour@engrami\.app/`. The reviews paragraphs are still there (`/Avis sur les decks/`, `/Reviews of decks/`);
  - `'legal: every earlier version is upgraded in one run; current and hand-edited pages are left alone'`. Use the same fake `payload` as the existing tests. For each `v` of `earlierLegalTexts`:
    - pages built from `v` give `['fr:terms', 'fr:privacy', 'en:terms', 'en:privacy']`, terms written with `version === LEGAL_TEXTS_VERSION`, bodies equal to `legalRichText(engramiLegalTexts[l][k].body)` read with `plainText`;
    - pages built from `engramiLegalTexts` give `[]`;
    - with `earlierLegalTexts.at(-1)`, an FR privacy page with one word changed by hand is not in the result.
- [ ] **Step 2: Run** `node --import tsx --test tests/legal-texts.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the texts, the list, the matching and the migration.
- [ ] **Step 4: Run** `pnpm test:unit`, then `pnpm test --group=database` (`migrations.integration.ts`: no pending migration) and `pnpm test --group=web` (`public-site.integration.ts` reads `engramiLegalTexts`). Expected: PASS.
- [ ] **Step 5: Commit** (stage and stop): `docs(legal): decks stay published after account deletion`

**Rebase step (whichever of this branch and `feat/deck-stats` merges second):**
- *If `feat/deck-stats` is already on `main`*, `main` has `earlierLegalTexts = [previousLegalTexts, reviewsLegalTexts]`, the generalised matching, and `engramiLegalTexts` holding the statistics paragraph. Resolve `legal-texts.ts` like this:
  1. Keep `main`'s matching code.
  2. Rename `main`'s `engramiLegalTexts` object to `export const statsLegalTexts`.
  3. Set `earlierLegalTexts = [previousLegalTexts, reviewsLegalTexts, statsLegalTexts]`.
  4. Build `keptDecksLegalTexts` from `statsLegalTexts` instead of `reviewsLegalTexts` (same anchors; they don't touch the statistics paragraph).
  5. Keep `engramiLegalTexts = keptDecksLegalTexts` and `LEGAL_TEXTS_VERSION = '2026-12-26'`.
  6. Put `20261226_000000_legal_texts_kept_decks` last in `src/migrations/index.ts`.
  7. In the stats test `'… still holding the 2026-12-24 texts gets the statistics; the terms, unchanged, are left alone'`, the terms now move too. Expect `['fr:terms', 'fr:privacy', 'en:terms', 'en:privacy']`, with terms at `LEGAL_TEXTS_VERSION`.
  Task 4's own tests loop over `earlierLegalTexts`, so they need no change.
- *If this branch is already on `main`*, the stats branch:
  1. Keeps this branch's list and matching.
  2. Adds `export const statsLegalTexts` built from `keptDecksLegalTexts`.
  3. Appends it to `earlierLegalTexts`.
  4. Points `engramiLegalTexts` at the newest object.
  5. Keeps `LEGAL_TEXTS_VERSION = '2026-12-26'`, since the terms don't change.
  6. Builds its "2026-12-24 texts" test fixture from `keptDecksLegalTexts` (terms `version: '2026-12-26'`) so that only the privacy pages move.
  Its `20261225_*` migrations run before this one on a fresh database. Both call the same function, which always writes the newest texts, so the order changes nothing.

### Task 5: Final check

- [ ] **Step 1:** `grep -rn -i "masque ses decks\|ne peuvent pas être validés de nouveau\|ne peut pas être rétabli" README.md deploy docs/*.md src`. Expected: no hit (historical plans and specs under `docs/superpowers/` are left as they are).
- [ ] **Step 2:** Run `pnpm test` once. Expected: « Tous les tests sont passés. » If something fails, fix it and rerun only its group, then run `pnpm test` once more at the very end.
- [ ] **Step 3:** Report to the controller: the files changed, the terms version choice (`2026-12-26`), and that the commits are staged and waiting for the owner's yes.
