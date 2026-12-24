/** What a subject, an owner and a public identity are for a deck: the decks side of the ratings ports. */
import type { DeckStatus } from '../domain/status'
import type { RatingSubjects } from './ratings'

export interface DeckRatingFacts {
  /** The deck's status and its author's customers id (null once deleted), or null. */
  deck(deckId: number): Promise<{ status: DeckStatus; ownerPerson: number | null } | null>
  /** Whether the person follows at least one edition of the deck. */
  follows(person: number, deckId: number): Promise<boolean>
  /** The person's authors entry. */
  author(person: number): Promise<{ id: number; handle: string } | null>
}

export function deckRatingSubjects(facts: DeckRatingFacts): RatingSubjects {
  return {
    async subject(deckId) {
      const deck = await facts.deck(deckId)
      return deck ? { ownerPerson: deck.ownerPerson, visible: deck.status === 'approved' } : null
    },
    async canReview(person, deckId) {
      const deck = await facts.deck(deckId)
      if (deck?.status !== 'approved') return 'no_subject'
      if (person === deck.ownerPerson) return 'own_subject'
      return (await facts.follows(person, deckId)) ? 'ok' : 'not_following'
    },
    async publicIdentity(person) {
      const author = await facts.author(person)
      return author ? { nameId: author.id, handle: author.handle } : null
    },
  }
}
