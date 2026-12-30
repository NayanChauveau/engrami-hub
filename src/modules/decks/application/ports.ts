import type { DeckId, Handle } from '../domain/handle'
import type { MediaRef } from '../domain/media'
import type { TagSlug } from '../domain/tags'
import type { CatalogueWrites } from './catalogue-index'
import type { Author, Deck, EditionHistory, PendingDeck, RecordId } from '../domain/model'
import type { DeckStatus } from '../domain/status'
import type { TokenHasher } from '../domain/token'
import type { Provenance } from '../domain/trusted-publishing'

/**
 * Where authors and decks live. Uniqueness (one author per customer, one handle, one `deckId` per
 * author) is the store's job, since only the database can enforce it under concurrency: a
 * conflicting write throws `DecksError` (`handle_taken`, `handle_already_chosen`, `deck_exists`).
 */
export interface DecksStore {
  authorOfCustomer(customerId: RecordId): Promise<Author | null>
  createAuthor(customerId: RecordId, handle: Handle): Promise<Author>
  deckOf(authorId: RecordId, deckId: DeckId): Promise<Deck | null>
  /** A new `pending` deck, without a token (`null`) unless a hash is given. */
  createDeck(authorId: RecordId, deckId: DeckId, tokenHash: string | null): Promise<Deck>
  /** Replaces the token hash; `null` revokes the token. */
  setTokenHash(deck: RecordId, tokenHash: string | null): Promise<void>
  /**
   * Looked up by the hash (an indexed equality), never by comparing tokens. An empty hash names no
   * deck: a deck without a token never matches.
   */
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

/** A tag row as stored: `mergedInto` is the tag that replaces it, if any. */
export type TagRow = Tag & Readonly<{ mergedInto: RecordId | null }>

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
  /**
   * The tag of that slug, following `mergedInto` to the tag that replaces it; null if unknown. A
   * slug banned itself stays banned through its merge: `bannedAt` is the first ban on the way.
   */
  resolve(slug: TagSlug): Promise<Tag | null>
  /** The row of that slug as it is, merged or not (what the administrators moderate). */
  own(slug: TagSlug): Promise<TagRow | null>
  /** The tag of that slug (created with `label` if it is new), resolved like `resolve`. */
  ensure(slug: TagSlug, label: string): Promise<Tag>
  /**
   * The deck's shown tags, author's first, then by label: a merged tag as its target, a banned one
   * left out (the rows themselves move in the background, see `rewriteBatch`).
   */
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
  /** Stops showing the tag (and the tags merged into it); whether one was shown. */
  removeShown(deck: RecordId, tag: RecordId): Promise<boolean>
  /** Forbids proposing the tag on the deck again (and drops its proposals). */
  block(deck: RecordId, tag: RecordId): Promise<void>
  isBlocked(deck: RecordId, tag: RecordId): Promise<boolean>
  /**
   * Records the customer's proposal unless it exists, under the deck's lock like
   * `addCommunityTag` and `block`: a tag the deck shows or blocks by then gets no proposal
   * ('shown', 'blocked'), so a proposal never outlives the decision that dropped the others.
   */
  propose(
    deck: RecordId,
    tag: RecordId,
    customerId: RecordId,
  ): Promise<'proposed' | 'shown' | 'blocked'>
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
   * Records that `from` is merged into `into` (and repoints the tags merged into `from`), both rows
   * locked; `invalid_tags` when either is already merged or `into` is banned. The decks move later,
   * through `rewriteBatch`.
   */
  recordMerge(from: RecordId, into: RecordId): Promise<void>
  /** Records the tag's ban (this row only); its decks lose it later, through `rewriteBatch`. */
  recordBan(tag: RecordId): Promise<void>
  /**
   * Applies the tag's moderation to at most `limit` of the decks that still hold its rows, in one
   * transaction: a merged tag's deck tags, proposals and blocks move to its target (a deck that
   * already shows the target keeps one row, the author's source winning); a banned tag leaves the
   * decks and their proposals. Returns the decks changed: none once nothing is left (or the tag
   * is neither merged nor banned), so running it again is harmless.
   */
  rewriteBatch(tag: RecordId, limit: number): Promise<RecordId[]>
  /**
   * The tags whose slug starts with `prefix` that the catalogue shows on at least one deck (as of
   * its last refresh), neither merged nor banned, by slug.
   */
  autocomplete(prefix: string, limit: number): Promise<Tag[]>
}

/**
 * Which media files each author holds (proved by sending the bytes, or backfilled from their
 * versions). Each distinct sha256 counts once per author in the quota.
 */
export interface HoldingsStore {
  /** The sha256s of `sha256s` the author holds; refreshes their lastSeenAt. */
  held(author: RecordId, sha256s: readonly string[]): Promise<Set<string>>
  /** Sum of size over the author's holdings. */
  heldBytes(author: RecordId): Promise<number>
  /** Inserts missing holdings (referenced=false), keeps existing rows. Returns how many were new. */
  addUnreferenced(author: RecordId, files: readonly MediaRef[]): Promise<number>
  /**
   * Deletes the author's holdings of `sha256s`, referenced or not: their blob files are gone, so
   * the author must send the bytes again (the versions' maps still name the blob paths).
   */
  forget(author: RecordId, sha256s: readonly string[]): Promise<void>
}

/** Why an OIDC token was refused. `unavailable`: the issuer's keys could not be fetched. */
export type OidcRefusal =
  'malformed' | 'signature' | 'issuer' | 'audience' | 'expired' | 'unavailable'

/**
 * Checks a GitHub Actions OIDC token: its signature by a key of the issuer's JWKS, its header, and
 * its `iss`, `aud`, `exp`, `nbf` and `iat`. The other claims are left to `parseClaims`. Never
 * throws, whatever the token holds.
 */
export interface OidcVerifier {
  verify(jwt: string): Promise<{ ok: true; payload: unknown } | { ok: false; reason: OidcRefusal }>
}

/**
 * The short-lived publish sessions a verified OIDC exchange opens: one deck, the sha256 of the
 * `ens_` token (never the token), the OIDC token's `jti` and the provenance. The `jti` is unique in
 * the database: a second exchange of one OIDC token is `jti_used`, whatever runs concurrently.
 */
export interface PublishSessionsStore {
  create(row: {
    deck: RecordId
    tokenHash: string
    jti: string
    expiresAt: Date
    source: Provenance
  }): Promise<'created' | 'jti_used'>
  /** The session of that token hash, or null (unknown, revoked, or expired at `at`). */
  byTokenHash(hash: string, at: Date): Promise<{ deck: RecordId; source: Provenance } | null>
  /**
   * Revokes every session of the deck (unlinked, another repository, publishing turned off): their
   * tokens stop working, and the rows stay until they expire, so their `jti` stays used.
   */
  revokeDeck(deck: RecordId): Promise<void>
  /** Deletes the sessions expired at `at` (revoked or not); returns how many. */
  purgeExpired(at: Date): Promise<number>
}
