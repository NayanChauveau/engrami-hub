# Keep decks when an account is deleted — design

Short design (small change). Status: approved by the owner on 2026-12-24.

## Intent

Decks are collaborative: people who follow a deck must keep using it after its author deletes
their account. An author can never delete a deck; a deck leaves only on request, when the
administrator hides it.

## Goals

- Deleting an account no longer hides its decks. An approved deck stays in the catalogue and is
  still served to the add-on; a pending deck stays pending.
- The account's publication tokens are still revoked, as today: nobody can publish a new version.
- The administrator may approve a pending deck of a deleted account (the `account_deleted`
  refusal is removed) and may hide any deck, as today. **(my call, approved with the design)**
- The deck page and the catalogue show the author's handle followed by « (compte supprimé) » /
  « (account deleted) », muted, as reviews do.
- Legal texts, FR and EN: the terms say published decks stay available after the account is
  deleted, under the handle marked as a deleted account, and that their removal can be asked at
  the contact address; the privacy policy says the same of the handle and the decks.

## Non-goals

- Deleting a deck (nobody can; removal is hiding by the administrator).
- Restoring decks already hidden with the reason « Compte supprimé »: there are none in
  production (owner, 2026-12-24), so no migration.
- Changing what happens to follows, devices, ratings or reports on account deletion.

## Anti-goals

- A deleted account's handle given to someone else (the `authors` entry still outlives the
  account).
- Anyone able to publish under a deleted account.

## Approaches

One sensible way: stop hiding in `retireAccountDecks` (keep the token revocation), drop the
`account_deleted` rule from `reviewDeck` and the `Decks` collection hook, and mark the handle in
the views. A migration to restore hidden decks was considered and dropped (none exist).

## Design

- `application/review.ts`: `retireAccountDecks` → revokes the decks' tokens only (rename to say
  so, e.g. `revokeAccountDeckTokens`); `review()` no longer computes `accountDeleted`.
- `domain/review.ts`: `ReviewRefusal` loses `account_deleted`; `ACCOUNT_DELETED_REASON` is
  removed with its export from `server.ts`, and the store's `retireDecksOfAuthor` becomes a
  token revocation.
- `adapters/payload/Decks.ts`: the `beforeChange` hook no longer refuses approving a deck of a
  deleted account.
- Views: the catalogue card, recent decks and the deck page know whether the author's account is
  gone (author `customer` null) and show the muted marker after the handle, with the existing
  `deleted` message (`catalogue-messages.ts`) or a new one if the wording differs.
- Legal texts: through the existing upgrade mechanism of `src/site/legal-texts.ts` (the
  2026-12-24 texts become an earlier version), with a data migration named after the existing
  ones. The deck statistics branch changes the same file and adds its own migration: whichever
  merges second appends its version after the other's.

## Tests

Unit: `reviewDeck` approves a pending deck of a deleted account; the account-deletion use case
revokes tokens and changes no status. Integration (Postgres): deleting an account leaves its
approved deck approved and served (`/d/…` answers 200), its pending deck pending, its tokens
revoked, the handle kept. UI: the marker on the catalogue card and the deck page. Legal texts:
the new sentences, and the upgrade from the previous version.
