import type { Payload } from 'payload'
import type { Upload } from './adapters/files/workspace'
import * as authorSpaceUseCases from './application/author-space'
import type { AuthorDeckSummary } from './application/author-space'
import * as catalogueUseCases from './application/catalogue'
import type {
  CatalogueCard,
  CatalogueParams,
  CataloguePage,
  DeckPageResult,
  Moderator,
  PreviewResult,
  TagPageResult,
  Viewer,
} from './application/catalogue'
import * as useCases from './application/decks'
import * as reviewUseCases from './application/review'
import * as mediaUseCases from './application/media'
import type { MissingResult, UploadResult } from './application/media'
import * as publishUseCase from './application/publish'
import type { PublishResult } from './application/publish'
import * as statsUseCase from './application/stats'
import type { DeckStats } from './application/stats'
import * as serveUseCase from './application/serve'
import type { ServeRequest, ServeResult } from './application/serve'
import {
  catalogueDeps,
  deckRatingFacts,
  deckReports,
  decksDeps,
  devices,
  follows,
  mediaDeps,
  publishDeps,
  ratings,
  serveDeps,
  statsDeps,
  tags,
} from './composition'
import type { PreviewLabels } from './application/catalogue'
import type { DeckReportInput } from './domain/deck-report'
import type { Author, Deck, EditionHistory, PendingDeck, RecordId } from './domain/model'

export { DecksError, type DecksErrorCode } from './domain/errors'
export type { AuthorDeckSummary } from './application/author-space'
export type {
  Author,
  Deck,
  EditionHistory,
  PendingDeck,
  ReceivedVersion,
  RecordId,
} from './domain/model'
export type { DeckStatus } from './domain/status'
export type { PublishBody, PublishResult } from './application/publish'
export type { MissingResult, StoredBody, UploadResult } from './application/media'
export type { ServeRequest, ServeResult } from './application/serve'
export { deckPagePath, editionAddress, previewPath, servePath } from './domain/serving'
export { CATALOGUE_SORTS } from './application/catalogue'
export type {
  CatalogueCard,
  CatalogueParams,
  CataloguePage,
  CatalogueSort,
  TagPageResult,
  DeckPageResult,
  PreviewResult,
  Moderator,
  PublicEdition,
  Viewer,
} from './application/catalogue'

/** The decks use cases bound to the site's adapters, for routes, pages and hooks. */
export const chooseHandle = (
  payload: Payload,
  customerId: RecordId,
  handle: string,
): Promise<Author> => useCases.chooseHandle(decksDeps(payload), customerId, handle)
export const createDeck = (
  payload: Payload,
  customerId: RecordId,
  deckId: string,
  tags: readonly string[],
): Promise<{ deck: Deck; token: string }> =>
  useCases.createDeck(decksDeps(payload), customerId, deckId, tags)
export const regenerateToken = (
  payload: Payload,
  customerId: RecordId,
  deckId: string,
): Promise<string> => useCases.regenerateToken(decksDeps(payload), customerId, deckId)
export const revokeToken = (
  payload: Payload,
  customerId: RecordId,
  deckId: string,
): Promise<void> => useCases.revokeToken(decksDeps(payload), customerId, deckId)
export const deckForToken = (payload: Payload, token: string): Promise<Deck | null> =>
  useCases.deckForToken(decksDeps(payload), token)

/** The customer's author space: their handle, if chosen, and their decks. */
export const authorSpace = (
  payload: Payload,
  customerId: RecordId,
): Promise<{ author: Author | null; decks: Deck[] }> =>
  authorSpaceUseCases.authorSpace(decksDeps(payload), customerId)
/** The author's decks as the author space lists them, named for a reader of `locale`. */
export const authorDeckSummaries = (
  payload: Payload,
  decks: readonly Deck[],
  locale: string,
): Promise<AuthorDeckSummary[]> => {
  const { store } = catalogueDeps(payload)
  return Promise.all(
    decks.map(async (deck) =>
      authorSpaceUseCases.summarizeDeck(deck, await store.editions(deck.id), locale),
    ),
  )
}
/** One of the customer's decks with its editions and received versions (`not_found` otherwise). */
export const authorDeck = (
  payload: Payload,
  customerId: RecordId,
  deckId: string,
): Promise<{ author: Author; deck: Deck; editions: EditionHistory[] }> =>
  authorSpaceUseCases.authorDeck(decksDeps(payload), customerId, deckId)
/**
 * The statistics of one of the customer's decks: the same ownership check as `authorDeck`
 * (`not_found` for another author's deck or an unknown one).
 */
export const authorDeckStats = (
  payload: Payload,
  customerId: RecordId,
  deckId: string,
): Promise<DeckStats> =>
  statsUseCase.authorDeckStats(decksDeps(payload), statsDeps(payload), customerId, deckId)
export type { DeckStats } from './application/stats'

/** The admin review (the admin endpoints run them in their request's transaction). */
export const approveDeck = (payload: Payload, id: RecordId): Promise<Deck> =>
  reviewUseCases.approveDeck(decksDeps(payload), id)
export const hideDeck = (payload: Payload, id: RecordId, reason: string): Promise<Deck> =>
  reviewUseCases.hideDeck(decksDeps(payload), id, reason)
export const pendingDecks = (payload: Payload): Promise<PendingDeck[]> =>
  reviewUseCases.pendingDecks(decksDeps(payload))

/** Publishes one compiled edition sent by a deck's CI (`POST /api/publish/<edition>`). */
export const publishEdition = (
  payload: Payload,
  input: { token: string; edition: string; archive: Upload },
): Promise<PublishResult> => publishUseCase.publishEdition(publishDeps(payload), input)

/** Which of these media the deck's author does not hold yet (`POST /api/publish-missing`). */
export const missingMedia = (
  payload: Payload,
  input: { token: string; body: () => Promise<unknown> },
): Promise<MissingResult> => mediaUseCases.missingMedia(mediaDeps(payload), input)

/** Stores a chunk of media sent ahead of an edition (`POST /api/publish-media`). */
export const uploadMedia = (
  payload: Payload,
  input: { token: string; archive: Upload },
): Promise<UploadResult> => mediaUseCases.uploadMedia(mediaDeps(payload), input)

/** Resolves a public `/d/<handle>/<deck-id>/<path>` request (index.json, deck.json, media). */
export const serveDeckFile = (payload: Payload, request: ServeRequest): Promise<ServeResult> =>
  serveUseCase.serveDeckFile(serveDeps(payload), request)

/** `/{locale}/decks?q=&tag=&lang=&license=&size=&sort=&after=|before=`: 20 decks from the index. */
export const catalogue = (payload: Payload, input: CatalogueParams): Promise<CataloguePage> =>
  catalogueUseCases.catalogue(catalogueDeps(payload), input)

/** `/{locale}/decks/tag/<slug>`: the catalogue filtered on a tag; a merged slug redirects. */
export const tagPage = (
  payload: Payload,
  input: CatalogueParams & { slug: string },
): Promise<TagPageResult> => catalogueUseCases.tagPage(catalogueDeps(payload), input)

/** The `limit` most recently updated approved decks, in the visitor's language (the homepage). */
export const recentDecks = (
  payload: Payload,
  input: { locale: string; limit: number },
): Promise<CatalogueCard[]> => catalogueUseCases.recentDecks(catalogueDeps(payload), input)

/** `/{locale}/d/<handle>/<deck-id>?edition=`: pending for its author only, hidden is gone. */
export const deckPage = (
  payload: Payload,
  input: {
    handle: string
    deckId: string
    edition: string | undefined
    locale: string
    viewer: Viewer
    moderator?: Moderator
  },
): Promise<DeckPageResult> => catalogueUseCases.deckPage(catalogueDeps(payload), input)

/** `/preview/<handle>/<deck-id>/<edition>/<note>/<side>`: one card side, as a sandboxed document. */
export const previewCard = (
  payload: Payload,
  input: {
    handle: string
    deckId: string
    edition: string
    index: string
    side: string
    labels: PreviewLabels
    viewer: Viewer
    moderator?: Moderator
  },
): Promise<PreviewResult> => catalogueUseCases.previewCard(catalogueDeps(payload), input)

/** Whether the deck at `/d/<handle>/<deck-id>` was hidden (its page then says "withdrawn"). */
export const deckGone = (payload: Payload, input: { handle: string; deckId: string }) =>
  catalogueUseCases.deckGone(catalogueDeps(payload), input)

export const startDeviceAuthorization = (payload: Payload, input: { deviceName: string }) =>
  devices(payload).startDeviceAuthorization(input)

export const findPendingByUserCode = (payload: Payload, code: string) =>
  devices(payload).findPendingByUserCode(code)

export const approveDevice = (payload: Payload, input: { userCode: string; customerId: number }) =>
  devices(payload).approveDevice(input)

export const denyDevice = (payload: Payload, input: { userCode: string; customerId: number }) =>
  devices(payload).denyDevice(input)

export const pollDeviceToken = (payload: Payload, input: { deviceCode: string }) =>
  devices(payload).pollDeviceToken(input)

export const deviceIdentity = (payload: Payload, token: string) =>
  devices(payload).deviceIdentity(token)

export const revokeDeviceToken = (payload: Payload, token: string) =>
  devices(payload).revokeDeviceToken(token)

export const listDevices = (payload: Payload, customerId: number) =>
  devices(payload).listDevices(customerId)

export const revokeDevice = (payload: Payload, customerId: number, deviceId: number) =>
  devices(payload).revokeDevice(customerId, deviceId)

export const revokeAllDevices = (payload: Payload, customerId: number) =>
  devices(payload).revokeAllDevices(customerId)

/** Follows of the signed-in visitor (site actions) or of a device token's account (add-on API). */
export const followEdition = (payload: Payload, customerId: number, address: string) =>
  follows(payload).follow(customerId, address)
export const unfollowEdition = (payload: Payload, customerId: number, address: string) =>
  follows(payload).unfollow(customerId, address)
export const listFollows = (payload: Payload, customerId: number) =>
  follows(payload).list(customerId)
export const isFollowing = (payload: Payload, customerId: number, address: string) =>
  follows(payload).isFollowing(customerId, address)
export type { FollowState, FollowView } from './application/follows'

/** Ratings (« Avis ») of an approved deck, by its numeric id. */
export const ratingsPage = (
  payload: Payload,
  subject: number,
  viewer: number | null,
  page: string | undefined,
) => ratings(payload).page(subject, viewer, page)
export const saveRating = (
  payload: Payload,
  person: number,
  subject: number,
  stars: unknown,
  body: unknown,
) => ratings(payload).save(person, subject, stars, body)
export const removeRating = (payload: Payload, person: number, rating: number) =>
  ratings(payload).remove(person, rating)
export const answerRating = (payload: Payload, person: number, rating: number, text: unknown) =>
  ratings(payload).answer(person, rating, text)
export const removeRatingAnswer = (payload: Payload, person: number, rating: number) =>
  ratings(payload).removeAnswer(person, rating)
export const reportRating = (
  payload: Payload,
  person: number,
  rating: number,
  reason: unknown,
  note: unknown,
) => ratings(payload).report(person, rating, reason, note)

/** The reported ratings, each with the public path of its deck (null once the deck is gone). */
export async function reportedRatings(payload: Payload) {
  const queue = await ratings(payload).reported()
  const paths = await deckRatingFacts(payload).paths([
    ...new Set(queue.map((entry) => entry.rating.subject)),
  ])
  return queue.map((entry) => ({
    ...entry,
    path: paths.get(entry.rating.subject) ?? null,
  }))
}
export type {
  RatingRefusal,
  RatingsPage,
  RatingSummary,
  RatingView,
  ReportReason,
} from './application/ratings'
export { MAX_RATING_TEXT, MAX_REPORT_NOTE, REPORT_REASONS } from './application/ratings'

/** A visitor (signed in or not) reports a deck; `key` is their address, for the rate limit. */
export const reportDeck = (payload: Payload, key: string, deck: number, input: DeckReportInput) =>
  deckReports(payload).report(key, deck, input)

/** The open deck reports, oldest first, each with its deck's public path. */
export const reportedDecks = (payload: Payload) => deckReports(payload).queue()
export type { DeckReportsRefusal, QueuedDeckReport } from './application/deck-reports'
export { MAX_HIDE_REASON } from './application/deck-reports'
export type { DeckReportReason } from './domain/deck-report'
export {
  DECK_REPORT_REASONS,
  MAX_REPORT_CONTACT,
  MAX_REPORT_DETAILS,
  MAX_REPORT_WORK,
} from './domain/deck-report'

export { deviceCodeAttempt } from './composition'
export { parseUserCode, formatUserCode } from './domain/device'

/** Tags on decks (author's, proposals, moderation), bound to the site's adapters. */
export const deckTags = (payload: Payload) => tags(payload)
export type { ProposalResult } from './application/tags'
