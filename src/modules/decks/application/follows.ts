import type { CatalogueWrites } from './catalogue-index'
import type { RecordId } from '../domain/model'
import { editionAddress, parseEditionAddress } from '../domain/serving'
import type { DeckStatus } from '../domain/status'

/** An edition as following needs it: its deck's status and owner, its latest version's summary. */
export interface FollowedEdition {
  editionId: number
  handle: string
  /** The deck's record id. */
  deck: RecordId
  deckId: string
  edition: string
  deckStatus: DeckStatus
  /** The `customers` id of the deck's author (null once their account is deleted). */
  ownerId: number | null
  /** From the latest version's summary; null without one. */
  name: string | null
  icon: string | null
  /** Whether the edition has a latest version (something to install). */
  published: boolean
}

export interface FollowRow extends FollowedEdition {
  followedAt: Date
}

/**
 * Where follows live. One follow per (customer, edition), held by the database under concurrency:
 * `add` of an existing follow changes nothing and returns its date.
 */
export interface FollowsStore {
  /** The edition `edition` of the deck `deckId` of the author `handle`, whatever its status. */
  edition(handle: string, deckId: string, edition: string): Promise<FollowedEdition | null>
  /** Creates the follow unless it exists; its creation date either way. */
  add(customerId: number, editionId: number, at: Date): Promise<Date>
  remove(customerId: number, editionId: number): Promise<void>
  has(customerId: number, editionId: number): Promise<boolean>
  /** The customer's follows, any order. */
  list(customerId: number): Promise<FollowRow[]>
  /** Deletes the customer's follows; the ids of the decks they were on. */
  removeAll(customerId: number): Promise<RecordId[]>
}

export type FollowState = 'available' | 'withdrawn'

/** One follow as the add-on and the « Decks suivis » page see it. */
export interface FollowView {
  /** The edition's add-on address (`editionAddress`), the follow's stable identifier. */
  address: string
  handle: string
  deckId: string
  edition: string
  name: string
  icon: string | null
  state: FollowState
  followedAt: Date
}

export interface FollowsDeps {
  store: FollowsStore
  /** The hub's public origin (`serverURL`): addresses are absolute, other hosts are refused. */
  origin: string
  /** sha256 hex of a string's UTF-8 bytes (the list's revision). */
  hash: (text: string) => string
  now: () => Date
  /** The catalogue's row of the deck, rewritten after each follow and unfollow. */
  index: CatalogueWrites
}

/** Hex characters of the list's sha256 kept as its revision. */
const REVISION_LENGTH = 32

/**
 * Whether `customerId` may see the edition, as on the deck page (`deckPage`): approved for anyone,
 * pending for its author only, never once hidden; and it must have a version to install.
 */
const visibleTo = (edition: FollowedEdition, customerId: number): boolean =>
  edition.published &&
  (edition.deckStatus === 'approved' ||
    (edition.deckStatus === 'pending' && edition.ownerId === customerId))

/**
 * Following editions from the site (server actions) and reading them from the add-on (device
 * token). A follow outlives its deck: a hidden deck, or one the follower may no longer see, is
 * listed `withdrawn`, never removed.
 */
export function followsUseCases(deps: FollowsDeps) {
  const { store, origin, hash, now, index } = deps
  const find = async (address: unknown) => {
    const parts = parseEditionAddress(origin, address)
    return parts ? store.edition(parts.handle, parts.deckId, parts.edition) : null
  }
  const view = (row: FollowedEdition, customerId: number, followedAt: Date): FollowView => ({
    address: editionAddress(origin, row.handle, row.deckId, row.edition),
    handle: row.handle,
    deckId: row.deckId,
    edition: row.edition,
    name: row.name || row.deckId,
    icon: row.icon || null,
    state: visibleTo(row, customerId) ? 'available' : 'withdrawn',
    followedAt,
  })
  return {
    /** Follows the edition at `address` (idempotent); `not_found` if the customer cannot see it. */
    async follow(customerId: number, address: unknown): Promise<FollowView | 'not_found'> {
      const edition = await find(address)
      if (!edition || !visibleTo(edition, customerId)) return 'not_found'
      const followedAt = await store.add(customerId, edition.editionId, now())
      await index.upsertDeck(edition.deck)
      return view(edition, customerId, followedAt)
    },
    /** Stops following the edition at `address`; nothing to do if it was not followed. */
    async unfollow(customerId: number, address: unknown): Promise<void> {
      const edition = await find(address)
      if (!edition) return
      await store.remove(customerId, edition.editionId)
      await index.upsertDeck(edition.deck)
    },
    /**
     * The customer's follows sorted by address, and the list's revision: a truncated sha256 of
     * what is returned, so it changes exactly when the list does.
     */
    async list(customerId: number): Promise<{ follows: FollowView[]; revision: string }> {
      const follows = (await store.list(customerId))
        .map((row) => view(row, customerId, row.followedAt))
        .sort((a, b) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0))
      const revision = hash(JSON.stringify(follows)).slice(0, REVISION_LENGTH)
      return { follows, revision }
    },
    async isFollowing(customerId: number, address: unknown): Promise<boolean> {
      const edition = await find(address)
      return edition ? store.has(customerId, edition.editionId) : false
    },
    removeAll: (customerId: number) => store.removeAll(customerId),
  }
}
