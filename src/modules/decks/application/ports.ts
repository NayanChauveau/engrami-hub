import type { DeckId, Handle } from '../domain/handle'
import type { TagSlug } from '../domain/tags'
import type { CatalogueWrites } from './catalogue-index'
import type { Author, Deck, EditionHistory, PendingDeck, RecordId } from '../domain/model'
import type { DeckStatus } from '../domain/status'
import type { TokenHasher } from '../domain/token'

/**
 * Where authors and decks live. Uniqueness (one author per customer, one handle, one `deckId` per
 * author) is the store's job, since only the database can enforce it under concurrency: a
 * conflicting write throws `DecksError` (`handle_taken`, `handle_already_chosen`, `deck_exists`).
 */
export interface DecksStore {
  authorOfCustomer(customerId: RecordId): Promise<Author | null>
  createAuthor(customerId: RecordId, handle: Handle): Promise<Author>
  deckOf(authorId: RecordId, deckId: DeckId): Promise<Deck | null>
  /** A new `pending` deck holding the hash of its first token. */
  createDeck(authorId: RecordId, deckId: DeckId, tokenHash: string): Promise<Deck>
  /** Replaces the token hash; `null` revokes the token. */
  setTokenHash(deck: RecordId, tokenHash: string | null): Promise<void>
  /** Looked up by the hash (an indexed equality), never by comparing tokens. */
  deckByTokenHash(tokenHash: string): Promise<Deck | null>
  touchToken(deck: RecordId, at: Date): Promise<void>
  authorById(id: RecordId): Promise<Author | null>
  deckById(id: RecordId): Promise<Deck | null>
  /** The author's decks, by `deckId`. */
  decksOfAuthor(authorId: RecordId): Promise<Deck[]>
  /** Writes an administrator's review (status and reason). */
  setReview(
    deck: RecordId,
    review: { status: DeckStatus; hiddenReason: string | null },
  ): Promise<Deck>
  /**
   * Revokes the tokens of every deck of the author, in one statement: all or nothing, whatever the
   * caller's transaction does with other documents. Statuses are untouched. Returns how many.
   */
  revokeDeckTokensOfAuthor(authorId: RecordId): Promise<number>
  /** The `pending` decks, oldest first. */
  pendingDecks(): Promise<PendingDeck[]>
  /** The deck's editions by code, each with its received versions, newest first. */
  editionsOf(deck: RecordId): Promise<EditionHistory[]>
}

export interface DecksDeps {
  store: DecksStore
  /** Secure random bytes. */
  random: (n: number) => Uint8Array
  /** sha256 hex of a token string. */
  hash: TokenHasher
  clock: () => Date
  /** Where a new deck's author tags go. */
  tags: TagsStore
  index: CatalogueWrites
}

/** A tag as the module sees it. A merged tag is never returned: `resolve` gives its target. */
export type Tag = Readonly<{
  id: RecordId
  slug: TagSlug
  label: string
  bannedAt: Date | null
}>

export type TagSource = 'author' | 'community'
export type ShownTag = Readonly<{ tag: Tag; source: TagSource }>

/** What the tags rules need to know of a deck, found by its public address. */
export type TaggedDeck = Readonly<{
  id: RecordId
  status: DeckStatus
  /** The `customers` id of the deck's author; null once their account is deleted. */
  ownerId: RecordId | null
}>

/**
 * Where tags live. The database keeps them consistent under concurrency: one `(deck, tag)` row
 * whatever the number of simultaneous requests, one proposal per `(deck, tag, customer)`, and the
 * cap of shown tags per deck held by `addCommunityTag` itself.
 */
export interface TagsStore {
  /** The deck at `/d/<handle>/<deckId>`, whatever its status. */
  deckByPath(handle: string, deckId: string): Promise<TaggedDeck | null>
  /** Whether the customer follows at least one edition of the deck. */
  isFollower(customerId: RecordId, deck: RecordId): Promise<boolean>
  /** The tag of that slug, following `mergedInto` to the tag that replaces it; null if unknown. */
  resolve(slug: TagSlug): Promise<Tag | null>
  /** The tag of that slug (created with `label` if it is new), resolved like `resolve`. */
  ensure(slug: TagSlug, label: string): Promise<Tag>
  /** The deck's shown tags, author's first, then by label. */
  shownTags(deck: RecordId): Promise<ShownTag[]>
  /**
   * Makes `tags` the deck's author tags: the others of the author go (a tag already shown by the
   * community becomes the author's), and an author's tag stops being blocked. Refused (false,
   * nothing changed) if the deck would then show more than `max` tags.
   */
  setAuthorTags(deck: RecordId, tags: readonly Tag[], max: number): Promise<boolean>
  /**
   * Shows a community tag unless the deck already shows `max` tags (false then). Showing a tag
   * that is already shown changes nothing and returns true. Deletes the tag's proposals.
   */
  addCommunityTag(deck: RecordId, tag: RecordId, max: number): Promise<boolean>
  /** Stops showing the tag; whether it was shown. */
  removeShown(deck: RecordId, tag: RecordId): Promise<boolean>
  /** Forbids proposing the tag on the deck again (and drops its proposals). */
  block(deck: RecordId, tag: RecordId): Promise<void>
  isBlocked(deck: RecordId, tag: RecordId): Promise<boolean>
  /** Records the customer's proposal unless it exists. */
  propose(deck: RecordId, tag: RecordId, customerId: RecordId): Promise<void>
  withdraw(deck: RecordId, tag: RecordId, customerId: RecordId): Promise<void>
  /** How many distinct customers propose the tag on the deck. */
  proposers(deck: RecordId, tag: RecordId): Promise<number>
  /** The tags the customer proposes on the deck. */
  proposedBy(deck: RecordId, customerId: RecordId): Promise<RecordId[]>
  clearProposals(deck: RecordId, tag: RecordId): Promise<void>
  /** The tags with at least `min` proposers on the deck, the earliest proposed first. */
  waitingProposals(deck: RecordId, min: number): Promise<Tag[]>
  /** The pending proposals of the deck, most proposed first. */
  proposalsOf(deck: RecordId): Promise<{ tag: Tag; proposers: number }[]>
  /**
   * Moves `from` into `into`: its deck tags, proposals and blocks become `into`'s (a deck that
   * already shows `into` keeps one row, the author's source winning), `from` stays as a redirect.
   * In one transaction. Returns the decks that changed.
   */
  merge(from: RecordId, into: RecordId): Promise<RecordId[]>
  /** Bans the tag site-wide and removes it from every deck. Returns the decks that changed. */
  ban(tag: RecordId): Promise<RecordId[]>
  /** The tags whose slug starts with `prefix`, neither merged nor banned, by slug. */
  autocomplete(prefix: string, limit: number): Promise<Tag[]>
}
