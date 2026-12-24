import type { Payload } from 'payload'
import { isAdminCollectionUser } from '@/core/payload/access'
import { deckPagePath } from '../paths'
import { reportedRatings } from '../server'
import { ReportedRatingList } from './ReportedRatingList'

const dateFormat = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Paris',
})

/**
 * Dashboard panel: the ratings reported by visitors and not yet handled, each with the deck, the
 * reviewer's public handle (never an email), the stars, the text and the reports. « Masquer » (with
 * a reason) and « Ignorer » call `POST /api/ratings/:id/hide|dismiss`, which only a verified
 * administrator passes; showing a rating again is done in its edit form.
 */
export async function ReportedRatings({ payload, user }: { payload: Payload; user?: unknown }) {
  if (!isAdminCollectionUser(user)) return null
  const queue = await reportedRatings(payload)
  return (
    <section
      aria-labelledby="reported-ratings-title"
      style={{
        margin: '0 0 calc(var(--base) * 2)',
        padding: 'var(--base)',
        border: '1px solid var(--theme-elevation-150)',
        borderRadius: 4,
      }}
    >
      <h2 id="reported-ratings-title" style={{ marginTop: 0 }}>
        Avis signalés
      </h2>
      <ReportedRatingList
        ratings={queue.map(({ rating, reports, path }) => ({
          id: rating.id,
          handle: rating.handle,
          deleted: rating.person === null,
          stars: rating.stars,
          body: rating.body,
          deck: path ? `${path.handle}/${path.deckId}` : null,
          page: path ? deckPagePath('fr', path.handle, path.deckId) : null,
          reports: reports.map((report) => ({
            reason: report.reason,
            note: report.note,
            date: dateFormat.format(report.at),
          })),
        }))}
      />
    </section>
  )
}
