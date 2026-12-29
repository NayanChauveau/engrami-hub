import type { Payload } from 'payload'
import { isAdminCollectionUser } from '@/core/payload/access'
import { githubIssueLink } from '../domain/suggestion-report'
import { deckPagePath } from '../paths'
import { reportedSuggestions } from '../server'
import { ReportedSuggestionList } from './ReportedSuggestionList'

const dateFormat = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Paris',
})

/**
 * Dashboard panel: the suggestions of fixes reported as abusive (« Signaler un abus » in the
 * issue) and not yet handled, oldest first: the deck's page, the field, the issue, the dates, how
 * many suggestions the account sent and the reporter's note. « Ignorer » and « Bloquer » (a reason
 * required: the account can no longer suggest) call `POST /api/card-suggestions/:id/dismiss|block`,
 * which only a verified administrator passes.
 */
export async function ReportedSuggestions({ payload, user }: { payload: Payload; user?: unknown }) {
  if (!isAdminCollectionUser(user)) return null
  const queue = await reportedSuggestions(payload)
  return (
    <section
      aria-labelledby="reported-suggestions-title"
      style={{
        margin: '0 0 calc(var(--base) * 2)',
        padding: 'var(--base)',
        border: '1px solid var(--theme-elevation-150)',
        borderRadius: 4,
      }}
    >
      <h2 id="reported-suggestions-title" style={{ marginTop: 0 }}>
        Suggestions signalées
      </h2>
      <ReportedSuggestionList
        reports={queue.map((report) => ({
          id: report.id,
          deck: report.path ? `${report.path.handle}/${report.path.deckId}` : null,
          page: report.path ? deckPagePath('fr', report.path.handle, report.path.deckId) : null,
          deckName: report.deckName,
          field: report.field,
          issueUrl: githubIssueLink(report.issueUrl),
          createdAt: dateFormat.format(report.createdAt),
          reportedAt: dateFormat.format(report.reportedAt),
          count: report.customer === null ? null : report.count,
          note: report.note,
          canBlock: report.customer !== null,
        }))}
      />
    </section>
  )
}
