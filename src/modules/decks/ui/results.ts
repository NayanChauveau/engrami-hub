import type { DeckReportsRefusal } from '../application/deck-reports'
import type { SuggestionSendRefusal } from '../application/card-suggestions'
import type { SettingsRefusal } from '../application/github-links'
import type { NoteHit } from '../application/note-search'
import type { RatingRefusal } from '../application/ratings'
import type { DecksErrorCode } from '../domain/errors'

/**
 * Why an author-space action failed: a rule of the module, a lost session, the site's maintenance
 * (visitors are kept out), or anything else.
 */
export type ActionError =
  DecksErrorCode | RatingRefusal | 'signed_out' | 'maintenance' | 'unexpected'

/** A failure the forms show as a whole (not under a field). */
export type Failure = 'signed_out' | 'maintenance' | 'error'
export const failureOf = (error: ActionError): Failure =>
  error === 'signed_out' || error === 'maintenance' ? error : 'error'
export interface Failed {
  ok: false
  error: ActionError
}

export type HandleResult = { ok: true } | Failed
/** A new deck has no token: « Create a token » on its page makes one when the author wants it. */
export type CreateDeckResult = { ok: true; deckId: string } | Failed
export type TokenResult = { ok: true; token: string } | Failed
export type RevokeResult = { ok: true } | Failed
export type FollowResult = { ok: true } | Failed
export type AnkiConnectedResult = { ok: true; connected: boolean } | Failed
export type RatingResult = { ok: true } | Failed
export type TagResult = { ok: true } | Failed
export type ProposeTagResult = { ok: true; outcome: 'shown' | 'pending' } | Failed
/** « Signaler ce deck »: no session needed, so no `signed_out`. */
export type DeckReportResult =
  { ok: true } | { ok: false; error: DeckReportsRefusal | 'maintenance' | 'unexpected' }

/** « Recevoir les corrections »: GitHub's address to send the author to. */
export type GithubStartResult = { ok: true; url: string } | Failed
export type GithubUnlinkResult = { ok: true } | Failed
/** The link's settings saved, or why not (a branch or workflow file refused comes with the others). */
export type GithubSettingsResult =
  { ok: true } | { ok: false; error: ActionError | SettingsRefusal }
/** The pick's own refusals (`link_state`, `link_repository`) come with the others. */
export type GithubPickResult =
  { ok: true } | { ok: false; error: ActionError | 'link_state' | 'link_repository' }

/** « Suggérer une correction »: the notes found (at most 20), or why the search could not run. */
export type SearchNotesResult = { ok: true; hits: NoteHit[] } | Failed
/**
 * The suggestion sent: where its issue is, only when that is a GitHub address (`null` otherwise:
 * the page then only says thanks), or the refusal.
 */
export type SendSuggestionResult =
  { ok: true; issueUrl: string | null } | { ok: false; error: SuggestionSendRefusal | ActionError }

/** « Signaler un abus »: the report is taken, or why not (the link is the same refusal for any wrong part). */
export type SuggestionReportResult =
  | { ok: true }
  | {
      ok: false
      error: 'invalid_link' | 'too_long' | 'rate_limited' | 'maintenance' | 'unexpected'
    }
