# Deck reviews — design

Status: approved by the owner on 2026-12-24. Decided with the owner on 2026-12-24; the kit's view from the
Telasora orchestrator (00), relayed and accepted by the owner. Lines marked **(my call)** were
filled in by Claude and are open to correction.

## Intent

Help a learner choose a deck: a rating out of 5 and a short comment from people who use it.
Errors in the cards are **not** reported here: they go to the deck's GitHub repository.

## Goals

- On a deck's page, a signed-in visitor who follows the deck can give a rating from 1 to 5 and,
  optionally, a short comment. One review per account and per deck (all editions together), which
  they can edit or delete.
- The deck page shows the average rating, the number of reviews and the reviews, newest first.
  The catalogue shows the average and the count.
- The deck's author can answer each review once (and edit or delete the answer).
- A review is signed with the reviewer's public handle (the existing `authors` handle). A visitor
  without one chooses it at their first review.
- Reviews are published at once. Anyone signed in can report one; the administrator hides it
  from `/admin`.
- Reviews are collaborative content: deleting an account **keeps** its reviews and its answers,
  signed with its handle shown greyed and marked « compte supprimé » / « account deleted »
  (owner, 2026-12-24). Its reports are deleted. The handle already outlives the account
  (`authors.customer` becomes null), so the name stays and is never given to someone else.
- The deck page offers (approved by the owner) « Signaler une erreur » / « Report an error » next to the
  existing « Source » link, pointing to `<homepage>/issues` when the deck's `homepage` is a
  `https://github.com/<owner>/<repo>` URL; nothing otherwise.

## Non-goals

- Discussions on a given card, threads, « useful » votes.
- Reviews from the Anki add-on, or any API for them.
- Email notifications (to the author of a new review, or to a reviewer of an answer).
- Ranking or sorting the catalogue by rating.
- Pre-moderation.

## Anti-goals

- An email address shown anywhere, or a review filed under an email: a person is their account
  (`customers` id), per the kit's rule.
- Reviews from people who never used the deck: only followers write.
- An author rating their own deck.
- User text that runs as HTML on the site.
- A review module that only works for decks: the logic must be able to move to the kit as is.

## Approaches

- **A. In the hub's `decks` module, with ports (chosen).** Collections `reviews` and
  `review-reports`; logic in `application/reviews.ts` that knows nothing about decks; three ports
  that `decks` fills. Reuses handles, follows, account deletion and the admin dashboard.
- B. A separate `reviews` module wired to `decks` by extension points. More plumbing for a module
  only the hub uses. Not now.
- C. An external comment service (Giscus on GitHub Discussions, Disqus): needs a GitHub account,
  has no rating, loads a third-party script. Rejected (the hub depends on no external service).

Kit rule (00 Telasora, 2026-12-24): a module enters the kit only when two sites use it and it
says nothing of a trade. No other site plans reviews today (ratings make no sense for Telasora's
artworks; nothing planned on the other site). So A now, with seams that make the move a plain relocation.

## Design

### Seams (what makes it movable)

`application/reviews.ts` speaks of a **subject** (an opaque id) and a **person** (a `customers`
id). It imports nothing from the rest of `decks`. Three ports, filled by `decks`:

- `canReview(person, subject) → 'ok' | 'not_following' | 'own_subject' | 'no_subject'`:
  for Engrami, the person follows at least one edition of the deck, is not its author, and the
  deck is approved.
- `publicIdentity(person) → { nameId: number; handle: string } | null`: the person's public
  name (for Engrami, their `authors` entry and handle), or `null` when they have none yet.
- `subject(subjectId) → { ownerPerson: number | null; visible: boolean } | null`: the deck's
  author (who may answer) and whether its reviews are shown (an approved deck: not pending, not
  hidden).

Storage behind its own port (`ReviewsStore`), like `FollowsStore`.

### Data

- `reviews`: `subject` (deck), `person` (customer, nullable), `name` (`authors` entry), `rating` (integer 1–5), `body` (plain text,
  optional, **(my call)** at most 1000 characters after trimming), `answer` (plain text, optional,
  at most 1000), `answeredAt`, `hidden` (boolean), `hiddenReason` (text, admin only),
  `createdAt`, `updatedAt`. Unique (`subject`, `person`).
- `review-reports`: `review`, `person` (reporter), `reason` (`spam` | `offensive` | `other`),
  `note` (optional, at most 500), `createdAt`, `handledAt`. Unique (`review`, `person`).
- Both: read by admin only through Payload; pages read through the use cases.
- Migration with both tables and their indexes.

### Rules

- Write or edit: signed in, `canReview` is `ok`, and a handle exists. Without a handle, the page
  shows the handle form first (`HandleForm`), with a sentence saying the handle is public, shown on
  reviews, used in deck addresses if they publish one day, and cannot be changed.
- Delete: the reviewer, at any time (even after unfollowing). Unfollowing keeps the review.
- Answer: only `subject.ownerPerson`; one per review; edit or delete it.
- Report: any signed-in person but the reviewer, once per review. A reported review stays
  visible until the admin acts.
- Hide / show again: admin only, with a reason. A hidden review is gone from the page and from the
  average; its reviewer sees it on the page marked « Masqué par la modération », and can still
  delete it. **(my call)** Editing a hidden review does not make it visible again.
- Deck pending or hidden: no review shown, none accepted.
- Text: plain text, line breaks kept, rendered escaped (never as HTML or Markdown); empty body
  allowed (a rating alone).
- **(my call)** Rate limit: 20 writes (review, answer, report) per account per 10 minutes.

### Screens

- **Deck page** (`ui/DeckView.tsx`): a section « Avis » / « Reviews » after the description: the
  average (one decimal) and count, then the visitor's own review or the form (stars as radio
  buttons, text area, « Publier ») when they may write, a line saying why they may not otherwise
  (sign in, follow the deck first, it is your deck), then the reviews, 20 at a time, newest first,
  each with handle, stars, date, text, the author's answer, and « Signaler » / « Répondre ».
  With no review yet: « Pas encore d'avis. »
- **Catalogue and recent decks**: average and count next to each deck that has at least one
  visible review.
- **Admin dashboard**: a panel « Avis signalés » next to the pending decks: each reported review
  with its reports, « Masquer » (reason required) and « Ignorer » (marks reports handled).
  Hidden reviews can be shown again from the `reviews` collection.

### Account deletion

In `decks`' `beforeCustomerDelete` (the accounts module's hook, already used for follows and
devices): the person's reviews and answers stay; their `person` link becomes `null` (as
`authors.customer` does), the review keeps its `authors` entry for the name, and the page shows
that name greyed with « compte supprimé ». The person's reports are deleted. A review whose
reviewer is gone can no longer be edited by anyone; the admin can still hide or delete it (a
request to erase it, sent to the contact address, is handled that way).

So `reviews` stores both `person` (customer, nullable, set to null on deletion) and `name`
(the `authors` entry, kept). The logic still knows nothing about decks.

Note: a deck author's answers stay visible only while the deck is shown. Today deleting an account
hides its decks; the owner wants that to change (2026-12-24): decks are collaborative, so an author
can never delete a deck, deleting an account no longer hides its decks (they stay usable, under the
handle marked as a deleted account), and a deck is removed only on request, by the administrator.
That is a separate change, not part of this design; once it lands, the answers of a deleted
author stay visible with their decks.

### Legal texts (`src/site/legal-texts.ts`, FR and EN)

- Terms: reviews are the reviewer's own, must stay about the deck, may be hidden; how to report.
- Privacy: a review is public with the handle; it is kept after the account is deleted, under
  the handle marked as a deleted account, and erased on request to the contact address; reports
  are seen by the publisher only and deleted with the reporter's account.

### Tests

Unit tests of the use cases with fake ports (every rule above, including length limits and
`own_subject`); integration on Postgres (unique constraints, account deletion, average); HTTP or
e2e for the deck page (form, handle first, report, hidden review), accessibility and 390 px.

## Left to the builder

- Exact layout of the section, within the design system.
- Server actions or route handlers for the writes, as the module already does for follows.
- How the average is read (SQL aggregate in the catalogue query is fine).
