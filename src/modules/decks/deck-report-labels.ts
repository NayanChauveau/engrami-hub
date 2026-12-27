import type { DeckReportReason } from './domain/deck-report'

/** The deck report reasons as the editor reads them, in the admin queue and in the e-mail. */
export const deckReportReasonLabels: Record<DeckReportReason, string> = {
  copyright: 'Droit d’auteur',
  illegal: 'Contenu illicite ou haineux',
  personal_data: 'Données personnelles',
  other: 'Autre',
}
