'use server'
import { headers } from 'next/headers'
import { requestIdentity } from '@/core/http/request-guards'
import type { DeviceDecision } from './AuthorizeDeviceView'
import { refresh } from 'next/cache'
import type { Payload } from 'payload'
import { requestMaintenance } from '@/core/http/maintenance'
import { logger } from '@/core/logger'
import {
  approveDevice,
  denyDevice,
  deviceCodeAttempt,
  revokeDevice,
  followEdition,
  unfollowEdition,
  saveRating,
  removeRating,
  answerRating,
  removeRatingAnswer,
  reportRating,
  chooseHandle,
  createDeck,
  regenerateToken,
  revokeToken,
} from '../server'
import { runAuthorAction, type AuthorActionEnv } from './author-action'
import type {
  CreateDeckResult,
  Failed,
  FollowResult,
  HandleResult,
  RatingResult,
  RevokeResult,
  TokenResult,
} from './results'
import { signedInCustomer, sitePayload } from './session'
import { DecksError } from '../domain/errors'

/** A Server Action's argument comes from the network: anything but a string counts as empty. */
const asText = (value: unknown): string => (typeof value === 'string' ? value : '')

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

/** Chooses the author's handle, then refreshes the page (which now shows the decks). */
export async function chooseHandleAction(handle: string): Promise<HandleResult> {
  return asAuthor('choose-handle', async (payload, customerId) => {
    await chooseHandle(payload, customerId, asText(handle))
    refresh()
    return { ok: true }
  })
}

/** Creates a deck; its first token comes back once, to this page only. */
export async function createDeckAction(
  deckId: string,
  tags: readonly string[] = [],
): Promise<CreateDeckResult> {
  return asAuthor('create-deck', async (payload, customerId) => {
    const { deck, token } = await createDeck(payload, customerId, asText(deckId), tags)
    refresh()
    return { ok: true, deckId: deck.deckId, token }
  })
}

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

/** Saves the signed-in visitor's stars and comment for the deck `subject` (create or edit). */
export async function saveRatingAction(
  subject: number,
  stars: number,
  body: string,
): Promise<RatingResult> {
  return asRater('save-rating', subject, (payload, customerId) =>
    saveRating(payload, customerId, subject, stars, asText(body)),
  )
}

/** The signed-in visitor deletes their own rating (and the reports on it). */
export async function deleteRatingAction(rating: number): Promise<RatingResult> {
  return asRater('delete-rating', rating, (payload, customerId) =>
    removeRating(payload, customerId, rating),
  )
}

/** The deck's author answers a rating. */
export async function answerRatingAction(rating: number, text: string): Promise<RatingResult> {
  return asRater('answer-rating', rating, (payload, customerId) =>
    answerRating(payload, customerId, rating, asText(text)),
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
  reason: string,
  note: string,
): Promise<RatingResult> {
  return asRater('report-rating', rating, (payload, customerId) =>
    reportRating(payload, customerId, rating, asText(reason), asText(note)),
  )
}
