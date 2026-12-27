import type { Payload } from 'payload'
import { isAdminCollectionUser } from '@/core/payload/access'
import { deckPagePath } from '../paths'
import { reportedDecks } from '../server'
import { ReportedDeckList } from './ReportedDeckList'

const dateFormat = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Paris',
})

/**
 * Dashboard panel: the decks reported by visitors (« Signaler ce deck ») and not yet handled, one
 * row per report, oldest first: the deck's page, the reason, the work for a copyright claim, the
 * details, the reporter's contact and the date. « Masquer le deck » (with a reason its author
 * reads) and « Ignorer » call `POST /api/deck-reports/:id/hide|dismiss`, which only a verified
 * administrator passes. Settling a report erases its contact.
 */
export async function ReportedDecks({ payload, user }: { payload: Payload; user?: unknown }) {
  if (!isAdminCollectionUser(user)) return null
  const queue = await reportedDecks(payload)
  return (
    <section
      aria-labelledby="reported-decks-title"
      style={{
        margin: '0 0 calc(var(--base) * 2)',
        padding: 'var(--base)',
        border: '1px solid var(--theme-elevation-150)',
        borderRadius: 4,
      }}
    >
      <h2 id="reported-decks-title" style={{ marginTop: 0 }}>
        Decks signalés
      </h2>
      <ReportedDeckList
        reports={queue.map((report) => ({
          id: report.id,
          deckId: report.deck,
          deck: report.path ? `${report.path.handle}/${report.path.deckId}` : null,
          page: report.path ? deckPagePath('fr', report.path.handle, report.path.deckId) : null,
          reason: report.reason,
          work: report.work,
          details: report.details,
          contact: report.contact,
          date: dateFormat.format(report.createdAt),
        }))}
      />
    </section>
  )
}
