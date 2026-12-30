import type { DeckId, Handle } from './handle'
import type { DeckStatus } from './status'
import type { Provenance } from './trusted-publishing'

/** Payload document ids (Postgres serials). */
export type RecordId = number

export type Author = Readonly<{ id: RecordId; customerId: RecordId | null; handle: Handle }>

/** A deck as the module sees it. Its token is never part of it: only its hash is stored. */
export type Deck = Readonly<{
  id: RecordId
  authorId: RecordId
  deckId: DeckId
  status: DeckStatus
  approvedAt: Date | null
  hiddenReason: string | null
  tokenLastUsedAt: Date | null
  /** Whether the deck has a deck token (`enk_`) now: none at creation, none once revoked. */
  hasToken: boolean
}>

/** A deck awaiting an administrator's review, as the admin lists it. */
/** What a reviewer needs to know about one received edition of a pending deck (its latest version). */
export type PendingEdition = Readonly<{
  code: string
  name: string
  description: string | null
  homepage: string | null
  icon: string | null
  notes: number
  version: string
  /** Where a verified publish built the latest version, `null` for a deck token publish. */
  source: Provenance | null
}>

/** A deck awaiting review: only once it has received a version (a bare name has nothing to review). */
export type PendingDeck = Readonly<{
  id: RecordId
  deckId: DeckId
  handle: Handle
  createdAt: Date
  /** Sorted by code; never empty. */
  editions: readonly PendingEdition[]
}>

/** One version received for an edition, as its author sees it. */
export type ReceivedVersion = Readonly<{ version: string; receivedAt: Date; notes: number }>

/** An edition of a deck and the versions received for it, newest first. */
export type EditionHistory = Readonly<{ code: string; versions: readonly ReceivedVersion[] }>
