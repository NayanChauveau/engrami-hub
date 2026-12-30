'use server'
import { headers } from 'next/headers'
import { requestIdentity } from '@/core/http/request-guards'
import type { DeviceDecision } from './AuthorizeDeviceView'
import { refresh } from 'next/cache'
import type { Payload } from 'payload'
import '@/core/zod'
import type { z } from 'zod'
import { requestMaintenance } from '@/core/http/maintenance'
import { logger } from '@/core/logger'
import { isLocale } from '@/core/i18n/locales'
import {
  approveDevice,
  denyDevice,
  deviceCodeAttempt,
  revokeDevice,
  followEdition,
  listDevices,
  unfollowEdition,
  saveRating,
  removeRating,
  answerRating,
  removeRatingAnswer,
  reportRating,
  reportDeck,
  reportSuggestion,
  chooseHandle,
  createDeck,
  deckTags,
  regenerateToken,
  revokeToken,
  pickGithubRepository,
  searchSuggestionNotes,
  sendSuggestion,
  startGithubLink,
  unlinkGithub,
  updateGithubSettings,
} from '../server'
import { handleSchema, type HandleInput } from './account-forms'
import { runAuthorAction, type AuthorActionEnv } from './author-action'
import { deckReportSchema, type DeckReportFormInput } from './deck-report-forms'
import type {
  AnkiConnectedResult,
  CreateDeckResult,
  DeckReportResult,
  Failed,
  FollowResult,
  GithubPickResult,
  GithubSettingsResult,
  GithubStartResult,
  GithubUnlinkResult,
  HandleResult,
  RatingResult,
  ProposeTagResult,
  RevokeResult,
  SearchNotesResult,
  SendSuggestionResult,
  SuggestionReportResult,
  TagResult,
  TokenResult,
} from './results'
import {
  authorTagsSchema,
  newDeckSchema,
  proposeTagSchema,
  type AuthorTagsInput,
  type NewDeckInput,
  type ProposeTagInput,
} from './tag-forms'
import {
  answerSchema,
  ratingSchema,
  reportSchema,
  refusalOf,
  type AnswerInput,
  type RatingInput,
  type ReportInput,
} from './rating-forms'
import { suggestionSchema, type SuggestionFormInput } from './suggest-fix-forms'
import { signedInCustomer, sitePayload } from './session'
import { DecksError } from '../domain/errors'
import type { DeckReportRefusal } from '../domain/deck-report'

/** A Server Action's argument comes from the network: anything but a string counts as empty. */
const asText = (value: unknown): string => (typeof value === 'string' ? value : '')
/** Likewise, only `true` itself says yes. */
const asYes = (value: unknown): boolean => value === true

const env: AuthorActionEnv<Payload> = {
  visitorBlocked: async () => (await requestMaintenance()).visitorBlocked,
  payload: sitePayload,
  customer: signedInCustomer,
  report: (error, action) => {
    logger.error({ err: error, action }, 'Action de l’espace auteur en échec')
  },
}

/** One author action of this request (see runAuthorAction). */
const asAuthor = <T extends { ok: boolean }>(
  name: string,
  action: (payload: Payload, customerId: number) => Promise<T>,
): Promise<T | Failed> => runAuthorAction(env, name, action)

/**
 * Chooses the author's handle (the form's schema, checked again here), then refreshes the page
 * (which now shows the decks).
 */
export async function chooseHandleAction(input: HandleInput): Promise<HandleResult> {
  return asAuthor<HandleResult>('choose-handle', async (payload, customerId) => {
    const parsed = handleSchema.safeParse(input)
    if (!parsed.success)
      return {
        ok: false,
        error:
          parsed.error.issues[0]?.message === 'reserved_handle'
            ? 'reserved_handle'
            : 'invalid_handle',
      }
    await chooseHandle(payload, customerId, parsed.data.handle)
    refresh()
    return { ok: true }
  })
}

/**
 * Creates a deck with its first tags (the form's schema, checked again here), without a token: one
 * is created on demand on the deck's page (« Create a token »).
 */
export async function createDeckAction(input: NewDeckInput): Promise<CreateDeckResult> {
  return asAuthor<CreateDeckResult>('create-deck', async (payload, customerId) => {
    const parsed = newDeckSchema.safeParse(input)
    if (!parsed.success)
      return {
        ok: false,
        error: parsed.error.issues.some((issue) => issue.path[0] === 'deckId')
          ? 'invalid_deck_id'
          : 'invalid_tags',
      }
    const { deckId, tags } = parsed.data
    const { deck } = await createDeck(payload, customerId, deckId, tags)
    refresh()
    return { ok: true, deckId: deck.deckId }
  })
}

/** Replaces the author's tags of one of their decks (1 to 5), then refreshes the page. */
export async function setAuthorTagsAction(
  deckId: string,
  input: AuthorTagsInput,
): Promise<TagResult> {
  return asAuthor<TagResult>('set-author-tags', async (payload, customerId) => {
    const parsed = authorTagsSchema.safeParse(input)
    if (!parsed.success) return { ok: false, error: 'invalid_tags' }
    await deckTags(payload).setAuthorTags(customerId, asText(deckId), parsed.data.tags)
    refresh()
    return { ok: true }
  })
}

/** A follower suggests a tag for the deck at `/d/<handle>/<deckId>` (« Suggest a tag »). */
export async function proposeTagAction(
  handle: string,
  deckId: string,
  input: ProposeTagInput,
): Promise<ProposeTagResult> {
  return asAuthor<ProposeTagResult>('propose-tag', async (payload, customerId) => {
    const parsed = proposeTagSchema.safeParse(input)
    if (!parsed.success) return { ok: false, error: 'invalid_tags' }
    const outcome = await deckTags(payload).propose(
      customerId,
      asText(handle),
      asText(deckId),
      parsed.data.label,
    )
    refresh()
    return { ok: true, outcome }
  })
}

/** A follower withdraws their own suggestion. */
export async function withdrawTagAction(
  handle: string,
  deckId: string,
  slug: string,
): Promise<TagResult> {
  return asAuthor('withdraw-tag', async (payload, customerId) => {
    await deckTags(payload).withdraw(customerId, asText(handle), asText(deckId), asText(slug))
    refresh()
    return { ok: true }
  })
}

/** The author shows a suggested tag on their deck. */
export async function acceptTagAction(deckId: string, slug: string): Promise<TagResult> {
  return asAuthor('accept-tag', async (payload, customerId) => {
    await deckTags(payload).accept(customerId, asText(deckId), asText(slug))
    refresh()
    return { ok: true }
  })
}

/** The author refuses a suggested tag, blocking it for the deck when `block` is true. */
export async function rejectTagAction(
  deckId: string,
  slug: string,
  block: boolean,
): Promise<TagResult> {
  return asAuthor('reject-tag', async (payload, customerId) => {
    await deckTags(payload).reject(customerId, asText(deckId), asText(slug), {
      block: asYes(block),
    })
    refresh()
    return { ok: true }
  })
}

/** The author removes a shown tag, blocking it for the deck when `block` is true. */
export async function removeTagAction(
  deckId: string,
  slug: string,
  block: boolean,
): Promise<TagResult> {
  return asAuthor('remove-tag', async (payload, customerId) => {
    await deckTags(payload).remove(customerId, asText(deckId), asText(slug), {
      block: asYes(block),
    })
    refresh()
    return { ok: true }
  })
}

/** A new token, shown once; on a deck without one it is « Create a token ». */
export async function regenerateTokenAction(deckId: string): Promise<TokenResult> {
  return asAuthor('regenerate-token', async (payload, customerId) => ({
    ok: true,
    token: await regenerateToken(payload, customerId, asText(deckId)),
  }))
}

export async function revokeTokenAction(deckId: string): Promise<RevokeResult> {
  return asAuthor('revoke-token', async (payload, customerId) => {
    await revokeToken(payload, customerId, asText(deckId))
    return { ok: true }
  })
}

export async function approveDeviceAction(code: string): Promise<DeviceDecision> {
  return asAuthor('approve-device', async (payload, customerId) => {
    const allowed = deviceCodeAttempt(
      requestIdentity(new Request('https://local.invalid', { headers: await headers() })),
    )
    const result = allowed
      ? await approveDevice(payload, { userCode: asText(code), customerId })
      : 'unknown'
    return { ok: true, state: result === 'approved' ? 'approved' : 'invalid' }
  })
}
export async function denyDeviceAction(code: string): Promise<DeviceDecision> {
  return asAuthor('deny-device', async (payload, customerId) => {
    const allowed = deviceCodeAttempt(
      requestIdentity(new Request('https://local.invalid', { headers: await headers() })),
    )
    const result = allowed
      ? await denyDevice(payload, { userCode: asText(code), customerId })
      : 'unknown'
    return { ok: true, state: result === 'denied' ? 'denied' : 'invalid' }
  })
}
export async function revokeDeviceAction(id: number): Promise<RevokeResult> {
  return asAuthor('revoke-device', async (payload, customerId) => {
    if (!Number.isSafeInteger(id) || id <= 0 || !(await revokeDevice(payload, customerId, id)))
      return { ok: true }
    refresh()
    return { ok: true }
  })
}

/**
 * Follows the edition at `address` (« Suivre dans Anki » on a deck page). `not_found` when the
 * visitor cannot see it (unknown, hidden, someone else's pending deck).
 */
export async function followEditionAction(address: string): Promise<FollowResult> {
  return asAuthor('follow-edition', async (payload, customerId) => {
    if ((await followEdition(payload, customerId, asText(address))) === 'not_found')
      throw new DecksError('not_found')
    refresh()
    return { ok: true }
  })
}

/**
 * Whether an Anki is connected to the visitor's account yet: the deck page's « Suivre » steps ask
 * it now and then while they wait for step 3. A yes refreshes the page (it now has a device).
 */
export async function ankiConnectedAction(): Promise<AnkiConnectedResult> {
  return asAuthor<AnkiConnectedResult>('anki-connected', async (payload, customerId) => {
    const connected = (await listDevices(payload, customerId)).length > 0
    if (connected) refresh()
    return { ok: true, connected }
  })
}

/** Stops following the edition at `address` (deck page, « Decks suivis »); idempotent. */
export async function unfollowEditionAction(address: string): Promise<FollowResult> {
  return asAuthor('unfollow-edition', async (payload, customerId) => {
    await unfollowEdition(payload, customerId, asText(address))
    refresh()
    return { ok: true }
  })
}

/** A rating or report id comes from the network: only a positive safe integer can name a row. */
const isId = (id: unknown): id is number => Number.isSafeInteger(id) && Number(id) > 0

/**
 * One rating action: a bad id is `not_found`; the use case's outcome comes back as is, and the
 * page is refreshed once it succeeded.
 */
const asRater = (
  name: string,
  id: number,
  action: (payload: Payload, customerId: number) => Promise<RatingResult>,
): Promise<RatingResult | Failed> =>
  asAuthor<RatingResult>(name, async (payload, customerId) => {
    if (!isId(id)) return { ok: false, error: 'not_found' }
    const outcome = await action(payload, customerId)
    if (outcome.ok) refresh()
    return outcome
  })

/**
 * A rating form's input, parsed again by its schema (rating-forms.ts): its refusal, or the
 * use case's outcome on the parsed values.
 */
const parsedThen = async <T>(
  schema: z.ZodType<T>,
  input: unknown,
  run: (values: T) => Promise<RatingResult>,
): Promise<RatingResult> => {
  const parsed = schema.safeParse(input)
  if (!parsed.success) return { ok: false, error: refusalOf(parsed.error) }
  return run(parsed.data)
}

/** Saves the signed-in visitor's stars and comment for the deck `subject` (create or edit). */
export async function saveRatingAction(subject: number, input: RatingInput): Promise<RatingResult> {
  return asRater('save-rating', subject, (payload, customerId) =>
    parsedThen(ratingSchema, input, ({ stars, body }) =>
      saveRating(payload, customerId, subject, stars, body),
    ),
  )
}

/** The signed-in visitor deletes their own rating (and the reports on it). */
export async function deleteRatingAction(rating: number): Promise<RatingResult> {
  return asRater('delete-rating', rating, (payload, customerId) =>
    removeRating(payload, customerId, rating),
  )
}

/** The deck's author answers a rating. */
export async function answerRatingAction(
  rating: number,
  input: AnswerInput,
): Promise<RatingResult> {
  return asRater('answer-rating', rating, (payload, customerId) =>
    parsedThen(answerSchema, input, ({ text }) => answerRating(payload, customerId, rating, text)),
  )
}

/** The deck's author deletes their answer to a rating. */
export async function deleteRatingAnswerAction(rating: number): Promise<RatingResult> {
  return asRater('delete-rating-answer', rating, (payload, customerId) =>
    removeRatingAnswer(payload, customerId, rating),
  )
}

/** The signed-in visitor reports another visitor's rating (a reason and an optional note). */
export async function reportRatingAction(
  rating: number,
  input: ReportInput,
): Promise<RatingResult> {
  return asRater('report-rating', rating, (payload, customerId) =>
    parsedThen(reportSchema, input, ({ reason, note }) =>
      reportRating(payload, customerId, rating, reason, note),
    ),
  )
}

/**
 * Anyone, signed in or not, reports a published deck (« Signaler ce deck »): refused during the
 * maintenance, like every visitor mutation; counted against the visitor's address (5 an hour), never
 * stored with the report.
 */
export async function reportDeckAction(
  deck: number,
  input: DeckReportFormInput,
): Promise<DeckReportResult> {
  try {
    if (await env.visitorBlocked()) return { ok: false, error: 'maintenance' }
    if (!isId(deck)) return { ok: false, error: 'not_found' }
    const parsed = deckReportSchema.safeParse(input)
    if (!parsed.success) {
      const code = parsed.error.issues[0]?.message
      return { ok: false, error: isReportRefusal(code) ? code : 'invalid_reason' }
    }
    const key = requestIdentity(new Request('https://local.invalid', { headers: await headers() }))
    return await reportDeck(await sitePayload(), key, deck, parsed.data)
  } catch (error) {
    env.report(error, 'report-deck')
    return { ok: false, error: 'unexpected' }
  }
}

const reportRefusals: readonly string[] = [
  'invalid_reason',
  'work_required',
  'contact_required',
  'invalid_contact',
  'details_required',
  'too_long',
] satisfies DeckReportRefusal[]
const isReportRefusal = (code: unknown): code is DeckReportRefusal =>
  typeof code === 'string' && reportRefusals.includes(code)

/** « Recevoir les corrections »: GitHub's address, where the author installs the App (or only authorizes it). */
export async function startGithubLinkAction(
  deckId: string,
  method: 'install' | 'oauth',
  locale?: string,
): Promise<GithubStartResult> {
  return asAuthor<GithubStartResult>('start-github-link', async (payload, customerId) => ({
    ok: true,
    url: await startGithubLink(
      payload,
      customerId,
      asText(deckId),
      method === 'oauth' ? 'oauth' : 'install',
      // The callback answers in this language: only one of the site's.
      typeof locale === 'string' && isLocale(locale) ? locale : undefined,
    ),
  }))
}

/** « Ne plus recevoir les corrections »: deletes the deck's link. */
export async function unlinkGithubAction(deckId: string): Promise<GithubUnlinkResult> {
  return asAuthor<GithubUnlinkResult>('unlink-github', async (payload, customerId) => {
    await unlinkGithub(payload, customerId, asText(deckId))
    refresh()
    return { ok: true }
  })
}

/** A switch or checkbox setting, or a field's text: anything else counts as left out. */
const asOptionalYes = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined
const asOptionalText = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined

/**
 * « Dépôt GitHub »: publishing from GitHub on or off, its branch and workflow file, learners'
 * suggestions on or off. The use case validates the branch and the workflow file and checks the
 * deck is the author's; a refused one comes back as its code, shown under its field.
 */
export async function updateRepositorySettingsAction(
  deckId: string,
  settings: {
    publishing?: boolean
    suggestions?: boolean
    publishBranch?: string
    publishWorkflow?: string
  },
): Promise<GithubSettingsResult> {
  return asAuthor<GithubSettingsResult>('update-github-settings', async (payload, customerId) => {
    // From the network: maybe not an object at all.
    const given: unknown = settings
    const field = (key: string): unknown =>
      typeof given === 'object' && given !== null
        ? (given as Record<string, unknown>)[key]
        : undefined
    const result = await updateGithubSettings(payload, customerId, asText(deckId), {
      publishing: asOptionalYes(field('publishing')),
      suggestions: asOptionalYes(field('suggestions')),
      publishBranch: asOptionalText(field('publishBranch')),
      publishWorkflow: asOptionalText(field('publishWorkflow')),
    })
    if (result.ok) refresh()
    return result
  })
}

/** The author's pick among the repositories GitHub listed (kept on the state, never in the address). */
export async function pickGithubRepositoryAction(
  deckId: string,
  repositoryId: number,
  state: string,
): Promise<GithubPickResult> {
  return asAuthor<GithubPickResult>('pick-github-repository', async (payload, customerId) => {
    const picked = Number.isSafeInteger(repositoryId)
      ? await pickGithubRepository(payload, customerId, asText(deckId), repositoryId, asText(state))
      : ({ error: 'repository' } as const)
    if ('error' in picked)
      return { ok: false, error: picked.error === 'state' ? 'link_state' : 'link_repository' }
    refresh()
    return { ok: true }
  })
}

/** The longest search a learner may send (the index folds and bounds it again). */
const MAX_NOTE_QUERY = 200

/**
 * « Suggérer une correction »: the notes of an edition that match what the learner typed, at most
 * 20. For a signed-in learner (the page is), so that nobody scans the index anonymously.
 */
export async function searchNotesAction(
  deck: { handle: string; deckId: string },
  edition: string,
  query: string,
): Promise<SearchNotesResult> {
  return asAuthor<SearchNotesResult>('search-notes', async (payload) => {
    const text = asText(query).trim().slice(0, MAX_NOTE_QUERY)
    if (text === '') return { ok: true, hits: [] }
    return {
      ok: true,
      hits: await searchSuggestionNotes(payload, {
        handle: asText(deck.handle),
        deckId: asText(deck.deckId),
        edition: asText(edition),
        query: text,
      }),
    }
  })
}

/** The issue's address is shown only when it is on GitHub (never a link the learner did not expect). */
const githubIssueUrl = (url: string): string | null =>
  url.startsWith('https://github.com/') ? url : null

/**
 * « Suggérer une correction »: sends the signed-in learner's suggestion. The form's schema is run
 * again here and the language is checked (it builds an address in the issue). The use case runs
 * without the request's transaction: its limits count rows other sends created a moment ago.
 */
export async function sendSuggestionAction(
  deck: { handle: string; deckId: string },
  input: SuggestionFormInput,
  locale: string,
): Promise<SendSuggestionResult> {
  return asAuthor<SendSuggestionResult>('send-suggestion', async (payload, customerId) => {
    const parsed = suggestionSchema.safeParse(input)
    if (!parsed.success || (locale !== 'fr' && locale !== 'en')) {
      return { ok: false, error: 'invalid' }
    }
    const { text, described, why, name, ...rest } = parsed.data
    const sent = await sendSuggestion(
      payload,
      customerId,
      { handle: asText(deck.handle), deckId: asText(deck.deckId) },
      {
        ...rest,
        ...(text === undefined ? {} : { text }),
        ...(described === undefined ? {} : { described }),
        ...(why === undefined ? {} : { why }),
        ...(name === undefined ? {} : { name }),
        locale,
      },
    )
    return sent.ok ? { ok: true, issueUrl: githubIssueUrl(sent.issueUrl) } : sent
  })
}

/**
 * « Signaler un abus » from an issue's link: no account, the token is the proof. Refused during
 * the maintenance, like every visitor mutation; counted against the visitor's address (5 an
 * hour). A wrong token and an unknown suggestion answer the same.
 */
export async function reportSuggestionAction(
  id: number,
  token: string,
  note: string,
): Promise<SuggestionReportResult> {
  try {
    if (await env.visitorBlocked()) return { ok: false, error: 'maintenance' }
    if (!isId(id)) return { ok: false, error: 'invalid_link' }
    const key = requestIdentity(new Request('https://local.invalid', { headers: await headers() }))
    const result = await reportSuggestion(await sitePayload(), key, id, asText(token), asText(note))
    if (result.ok) return { ok: true }
    return { ok: false, error: result.error === 'not_found' ? 'invalid_link' : result.error }
  } catch (error) {
    env.report(error, 'report-suggestion')
    return { ok: false, error: 'unexpected' }
  }
}
