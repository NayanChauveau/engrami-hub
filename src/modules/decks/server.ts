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
import { DecksError } from './domain/errors'
import * as reviewUseCases from './application/review'
import * as mediaUseCases from './application/media'
import type { MissingResult, UploadResult } from './application/media'
import * as publishUseCase from './application/publish'
import type { PublishResult } from './application/publish'
import * as trustedPublishingUseCase from './application/trusted-publishing'
import type { ExchangeResult } from './application/trusted-publishing'
import * as statsUseCase from './application/stats'
import type { DeckStats } from './application/stats'
import * as serveUseCase from './application/serve'
import type { ServeRequest, ServeResult } from './application/serve'
import {
  cardSuggestions,
  catalogueDeps,
  deckRatingFacts,
  deckReports,
  decksDeps,
  devices,
  follows,
  githubClient,
  githubLinkOf,
  githubLinks,
  latestHasSource,
  mediaDeps,
  publishDeps,
  ratings,
  serveDeps,
  statsDeps,
  suggestionModeration,
  suggestionReporting,
  tags,
  trustedPublishingDeps,
} from './composition'
import type { PreviewLabels } from './application/catalogue'
import type { SuggestionInput } from './domain/card-suggestion'
import { takesSuggestions } from './application/card-suggestions'
import type { SettingsChange } from './application/github-links'
import { previewNoteCard } from './application/note-preview'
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
export type { ExchangeResult } from './application/trusted-publishing'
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
): Promise<{ deck: Deck }> => useCases.createDeck(decksDeps(payload), customerId, deckId, tags)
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
/**
 * The author's decks as the author space lists them, named for a reader of `locale`. With
 * `verification`, each deck that has a version also says whether its latest version is verified
 * (one read of that edition's latest version).
 */
export const authorDeckSummaries = (
  payload: Payload,
  decks: readonly Deck[],
  locale: string,
  verification = false,
): Promise<AuthorDeckSummary[]> => {
  const { store } = catalogueDeps(payload)
  return Promise.all(
    decks.map(async (deck) => {
      const summary = authorSpaceUseCases.summarizeDeck(deck, await store.editions(deck.id), locale)
      return verification && summary.latestEdition !== null
        ? authorSpaceUseCases.withSource(
            summary,
            await latestHasSource(payload, deck.id, summary.latestEdition),
          )
        : summary
    }),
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

/**
 * Trades a GitHub Actions OIDC token for a short-lived `ens_` publish token for one deck
 * (`POST /api/publish-token`).
 */
export const exchangePublishToken = (
  payload: Payload,
  input: { oidc: unknown; deck: unknown },
): Promise<ExchangeResult> =>
  trustedPublishingUseCase.exchangeOidcToken(trustedPublishingDeps(payload), input)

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

/** Whether the GitHub App is configured: without it the corrections' link is not offered. */
export const githubLinkingEnabled = (): boolean => githubClient() !== null

/** The numeric id of the customer's deck (`not_found` for another author's deck or an unknown one). */
const ownDeck = async (payload: Payload, customerId: RecordId, deckId: string) =>
  (await authorSpaceUseCases.authorDeck(decksDeps(payload), customerId, deckId)).deck.id

const linkingOf = (payload: Payload) => {
  const links = githubLinks(payload)
  if (!links) throw new DecksError('not_found')
  return links
}

/** The deck's link to its repository (null: not linked); for the deck's author. */
export const deckGithubLink = async (payload: Payload, customerId: RecordId, deckId: string) =>
  githubLinkOf(payload, await ownDeck(payload, customerId, deckId))

/** The address that starts the installation (or only the authorization) on GitHub. */
export const startGithubLink = async (
  payload: Payload,
  customerId: RecordId,
  deckId: string,
  method: 'install' | 'oauth',
  locale?: string,
) =>
  linkingOf(payload).start(customerId, await ownDeck(payload, customerId, deckId), method, locale)

export const unlinkGithub = async (payload: Payload, customerId: RecordId, deckId: string) =>
  linkingOf(payload).unlink(customerId, await ownDeck(payload, customerId, deckId))

/** Changes the link's settings (publishing, suggestions, branch, workflow file), for its author. */
export const updateGithubSettings = async (
  payload: Payload,
  customerId: RecordId,
  deckId: string,
  change: SettingsChange,
) =>
  linkingOf(payload).updateSettings(customerId, await ownDeck(payload, customerId, deckId), change)

/** The repositories waiting for the author's pick on this state, if it is still good. */
export const pendingGithubPick = async (
  payload: Payload,
  customerId: RecordId,
  deckId: string,
  state: string,
) => {
  const links = githubLinks(payload)
  const pending = links ? await links.pending(customerId, state) : null
  if (!pending) return null
  return pending.deck === (await ownDeck(payload, customerId, deckId)) ? pending : null
}

export const pickGithubRepository = async (
  payload: Payload,
  customerId: RecordId,
  deckId: string,
  repositoryId: number,
  state: string,
) =>
  linkingOf(payload).pick(
    customerId,
    await ownDeck(payload, customerId, deckId),
    repositoryId,
    state,
  )
export type {
  DeckLink,
  PickableRepository,
  SettingsChange,
  SettingsRefusal,
} from './application/github-links'

/**
 * Whether a published deck takes suggestions: the GitHub App is configured, the deck's link to its
 * repository works and its author turned suggestions on. The deck page shows « Suggérer une
 * correction » only then.
 */
export const deckTakesSuggestions = async (payload: Payload, deck: RecordId): Promise<boolean> =>
  githubLinkingEnabled() && takesSuggestions(await githubLinkOf(payload, deck))

const deckRefOf = (handle: string, deckId: string) => ({ handle, deckId })

/** The suggestion page's view of an edition: open, or why not. */
export const suggestionAccess = (
  payload: Payload,
  input: { handle: string; deckId: string; edition: string },
) => cardSuggestions(payload).access(deckRefOf(input.handle, input.deckId), input.edition)

/** The note's fields, as stored and as text, or null. */
export const suggestionNote = (
  payload: Payload,
  input: { handle: string; deckId: string; edition: string; guid: string },
) => cardSuggestions(payload).note(deckRefOf(input.handle, input.deckId), input.edition, input.guid)

/** The notes of the edition that match the query (at most 20). */
export const searchSuggestionNotes = (
  payload: Payload,
  input: { handle: string; deckId: string; edition: string; query: string },
) =>
  cardSuggestions(payload).search(deckRefOf(input.handle, input.deckId), input.edition, input.query)

/**
 * Sends a learner's suggestion. Without a request: its limits count rows other sends created a
 * moment ago, which only an autocommit read sees.
 */
export const sendSuggestion = (
  payload: Payload,
  customer: RecordId,
  deck: { handle: string; deckId: string },
  input: SuggestionInput,
) => cardSuggestions(payload).send(customer, deckRefOf(deck.handle, deck.deckId), input)

/** `/preview/<handle>/<deck-id>/<edition>/note/<guid>/<side>`: one side of a note, from the note index. */
export const previewNote = async (
  payload: Payload,
  input: {
    handle: string
    deckId: string
    edition: string
    guid: string
    side: string
    labels: PreviewLabels
  },
): Promise<PreviewResult> => {
  if (input.side !== 'front' && input.side !== 'back') return { kind: 'missing' }
  const card = await cardSuggestions(payload).card(
    deckRefOf(input.handle, input.deckId),
    input.edition,
    input.guid,
  )
  if (!card) return { kind: 'missing' }
  return previewNoteCard(catalogueDeps(payload), card, { ...input, side: input.side })
}
export type { SuggestionSendRefusal } from './application/card-suggestions'
export type { NoteHit } from './application/note-search'
export type { SuggestionInput } from './domain/card-suggestion'

/**
 * « Signaler un abus »: the facts of the suggestion whose report link this is; `null` for a wrong
 * token or an unknown id, the same for both.
 */
export const suggestionReportView = (payload: Payload, id: number, token: string) =>
  suggestionReporting(payload).view(id, token)

/** An abuse report from an issue's link; `key` is the visitor's address, for the rate limit. */
export const reportSuggestion = (
  payload: Payload,
  key: string,
  id: number,
  token: string,
  note: string,
) => suggestionReporting(payload).report(key, id, token, note)

/** The open abuse reports on suggestions, oldest first (the administration's panel). */
export const reportedSuggestions = (payload: Payload) => suggestionModeration(payload).queue()
export type { ReportedSuggestion } from './adapters/payload/suggestion-reports-store'
