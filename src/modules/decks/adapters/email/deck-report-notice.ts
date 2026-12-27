import type { Payload } from 'payload'
import { sendEmailNow, type OutgoingEmail } from '@/core/email/send'
import { logger } from '@/core/logger'
import { teamAddress } from '@/core/payload/globals/SiteSettings'
import type { DeckReportNotice } from '../../application/deck-reports'
import type { DeckReportReason } from '../../domain/deck-report'
import { deckReportReasonLabels } from '../../deck-report-labels'
import { deckPagePath } from '../../paths'

/**
 * The editor's e-mail for a new deck report: the deck's page, the reason, the work for a
 * copyright claim, and the administration where the report waits. Never the reporter's contact
 * or details (they stay in the administration, and out of the e-mail journal).
 */
export function deckReportEmail(input: {
  to: string
  origin: string
  admin: string
  reason: DeckReportReason
  work: string
  path: { handle: string; deckId: string } | null
}): OutgoingEmail {
  const deck = input.path ? `${input.path.handle}/${input.path.deckId}` : 'deck sans auteur'
  const page = input.path
    ? `${input.origin}${deckPagePath('fr', input.path.handle, input.path.deckId)}`
    : null
  return {
    kind: 'deckReport',
    to: input.to,
    subject: `Signalement de deck : ${deckReportReasonLabels[input.reason]} — ${deck}`,
    text: [
      `Un deck vient d’être signalé sur Engrami (${deckReportReasonLabels[input.reason]}).`,
      '',
      `Deck : ${deck}`,
      ...(page ? [`Page : ${page}`] : []),
      ...(input.work ? [`Œuvre concernée : ${input.work}`] : []),
      '',
      `À traiter rapidement dans l’administration (« Decks signalés ») : ${input.origin}${input.admin}`,
      'Le détail et le contact du signalant n’y sont visibles que par l’éditeur.',
    ].join('\n'),
  }
}

/**
 * Tells the team's address (site settings, « Email de l’équipe ») of a new report. A site
 * without one sends nothing; a failure is logged and never refuses the report, which waits in
 * the administration anyway.
 */
export const deckReportNotifier =
  (payload: Payload, path: (deck: number) => Promise<{ handle: string; deckId: string } | null>) =>
  async (report: DeckReportNotice): Promise<void> => {
    try {
      const to = await teamAddress(payload)
      if (!to) return
      await sendEmailNow(
        deckReportEmail({
          to,
          origin: payload.config.serverURL,
          admin: payload.config.routes.admin,
          reason: report.reason,
          work: report.work,
          path: await path(report.deck),
        }),
        {
          payload,
          log: (err) => {
            logger.warn({ err }, 'deck report: e-mail journal failed')
          },
        },
      )
    } catch (err) {
      logger.error({ err, report: report.id }, 'deck report: the editor could not be told')
    }
  }
