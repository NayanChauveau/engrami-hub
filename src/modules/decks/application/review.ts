import { DecksError } from '../domain/errors'
import type { Deck, PendingDeck, RecordId } from '../domain/model'
import { reviewDeck } from '../domain/review'
import type { DeckStatus } from '../domain/status'
import {
  commitURL,
  repositoryURL,
  shortCommit,
  type Provenance,
} from '../domain/trusted-publishing'
import type { DecksDeps } from './ports'

async function review(
  deps: DecksDeps,
  id: RecordId,
  to: DeckStatus,
  reason: string | null,
): Promise<Deck> {
  const deck = await deps.store.deckById(id)
  if (!deck) throw new DecksError('not_found')
  const decision = reviewDeck({ status: deck.status }, to, reason)
  if (!decision.ok) throw new DecksError(decision.error)
  // A deck enters the catalogue with at least one tag of its author (the catalogue filters by tag).
  if (to === 'approved' && !(await deps.tags.shownTags(deck.id)).some((t) => t.source === 'author'))
    throw new DecksError('missing_tags')
  // The catalogue's row follows the status change in the `decks` collection's hook, so that the
  // administration's edit form is covered as well as this path.
  return deps.store.setReview(deck.id, decision.value)
}

/** An administrator publishes a deck: it enters the catalogue. */
export const approveDeck = (deps: DecksDeps, id: RecordId): Promise<Deck> =>
  review(deps, id, 'approved', null)

/** An administrator hides a deck, with a reason: it leaves the catalogue and is no longer served. */
export const hideDeck = (deps: DecksDeps, id: RecordId, reason: string): Promise<Deck> =>
  review(deps, id, 'hidden', reason)

/** The decks awaiting review, oldest first. */
export const pendingDecks = (deps: DecksDeps): Promise<PendingDeck[]> => deps.store.pendingDecks()

/**
 * What the review list shows of an edition's verified source (its latest version's), `null` for
 * an unverified one. The administrator reads a private repository's name and commit too, without
 * links (they would not open for them).
 */
export interface ReviewSource {
  repository: string
  commit: string
  private: boolean
  repositoryURL: string | null
  commitURL: string | null
}

export function reviewSource(source: Provenance | null): ReviewSource | null {
  if (!source) return null
  return {
    repository: source.repository,
    commit: shortCommit(source.sha),
    private: source.private,
    repositoryURL: source.private ? null : repositoryURL(source),
    commitURL: source.private ? null : commitURL(source),
  }
}

/**
 * When a customer deletes their account: the tokens of their decks are revoked, so nobody can
 * publish them again. The decks keep their status; the author entry stays, so that nobody else
 * takes the handle. Returns how many decks had their token revoked; an account that never chose a
 * handle has none.
 */
export async function revokeAccountDeckTokens(
  deps: DecksDeps,
  customerId: RecordId,
): Promise<number> {
  const author = await deps.store.authorOfCustomer(customerId)
  if (!author) return 0
  return deps.store.revokeDeckTokensOfAuthor(author.id)
}
