import type { Payload } from 'payload'
import { sendEmailNow, type OutgoingEmail } from '@/core/email/send'
import { logger } from '@/core/logger'
import { teamAddress } from '@/core/payload/globals/SiteSettings'
import type { SuggestionReportNotice } from '../../application/card-suggestions'
import { githubIssueLink } from '../../domain/suggestion-report'
import { deckPagePath } from '../../paths'

/**
 * The editor's e-mail for a new abuse report on a suggestion: the deck, the issue's address, the
 * suggestion's id, how many suggestions the account sent, and the administration where the report
 * waits. Never the learner's name, the reporter's note or any token (they stay in the
 * administration, and out of the e-mail journal).
 */
export function suggestionReportEmail(input: {
  to: string
  origin: string
  admin: string
  id: number
  count: number
  deck: { handle: string; deckId: string } | null
  deckName: string
  issueUrl: string | null
}): OutgoingEmail {
  const deck = input.deck ? `${input.deck.handle}/${input.deck.deckId}` : 'deck sans auteur'
  const page = input.deck
    ? `${input.origin}${deckPagePath('fr', input.deck.handle, input.deck.deckId)}`
    : null
  const issue = githubIssueLink(input.issueUrl)
  return {
    kind: 'suggestionReport',
    to: input.to,
    subject: `Suggestion signalée : ${deck}`,
    text: [
      'Une suggestion de correction vient d’être signalée comme abusive sur Engrami.',
      '',
      `Deck : ${input.deckName ? `${input.deckName} (${deck})` : deck}`,
      ...(page ? [`Page : ${page}`] : []),
      ...(issue ? [`Issue : ${issue}`] : []),
      `Suggestion : n° ${String(input.id)}`,
      `Suggestions envoyées par ce compte : ${String(input.count)}`,
      '',
      `À traiter dans l’administration (« Suggestions signalées ») : ${input.origin}${input.admin}`,
      'La note du signalement n’y est visible que par l’éditeur.',
    ].join('\n'),
  }
}

/**
 * Tells the team's address (site settings, « Email de l’équipe ») of a new report. A site without
 * one sends nothing; a failure is logged and never refuses the report, which waits in the
 * administration anyway.
 */
export const suggestionReportNotifier =
  (
    payload: Payload,
    facts: (id: number) => Promise<{
      count: number
      deck: { handle: string; deckId: string } | null
      deckName: string
      issueUrl: string | null
    } | null>,
  ) =>
  async (report: SuggestionReportNotice): Promise<void> => {
    try {
      const to = await teamAddress(payload)
      if (!to) return
      const found = await facts(report.id)
      if (!found) return
      await sendEmailNow(
        suggestionReportEmail({
          to,
          origin: payload.config.serverURL,
          admin: payload.config.routes.admin,
          id: report.id,
          ...found,
        }),
        {
          payload,
          log: (err) => {
            logger.warn({ err }, 'suggestion report: e-mail journal failed')
          },
        },
      )
    } catch (err) {
      logger.error({ err, report: report.id }, 'suggestion report: the editor could not be told')
    }
  }
