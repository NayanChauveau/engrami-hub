import type { Locale } from '@/core/i18n/locales'
import { catalogueMessages } from '../catalogue-messages'
import { githubIssueLink } from '../domain/suggestion-report'
import { Section } from './components/Section'
import type { SuggestionReportResult } from './results'
import { SuggestionReportForm } from './SuggestionReportForm'

const focus =
  'outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'

/** What the report page shows: the report's form, or the neutral invalid-link page. */
export type SuggestionReportState =
  | { kind: 'invalid' }
  | {
      kind: 'form'
      id: number
      token: string
      deckName: string
      field: string
      issueUrl: string | null
    }

/**
 * « Signaler un abus »: the deck, the field and the issue (a link only to a GitHub address) of the
 * suggestion whose link the visitor holds, then the form. A wrong, missing or unknown link is
 * always the same short « Lien invalide » page.
 */
export function SuggestionReportView({
  locale,
  state,
  report,
}: {
  locale: Locale
  state: SuggestionReportState
  report: (id: number, token: string, note: string) => Promise<SuggestionReportResult>
}) {
  const t = catalogueMessages[locale].suggestionReport
  const issue = state.kind === 'form' ? githubIssueLink(state.issueUrl) : null
  return (
    <div className="mx-auto flex w-full max-w-page flex-col gap-6 px-6 py-8 sm:py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold tracking-tight wrap-anywhere sm:text-3xl">
          {state.kind === 'invalid' ? t.invalidTitle : t.title}
        </h1>
        <p className="text-muted-foreground">
          {state.kind === 'invalid' ? t.invalidText : t.intro}
        </p>
      </header>
      {state.kind === 'form' && (
        <>
          <Section id="report-suggestion" title={t.deck}>
            <dl className="flex flex-col gap-2">
              <div>
                <dt className="text-sm text-muted-foreground">{t.deck}</dt>
                <dd className="wrap-anywhere">{state.deckName}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted-foreground">{t.field}</dt>
                <dd className="wrap-anywhere">{state.field}</dd>
              </div>
            </dl>
            {issue && (
              <p className="mt-3">
                <a
                  href={issue}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex min-h-11 items-center rounded-lg text-brand underline-offset-2 hover:underline ${focus}`}
                >
                  {t.issue}
                </a>
              </p>
            )}
          </Section>
          <SuggestionReportForm locale={locale} id={state.id} token={state.token} report={report} />
        </>
      )}
    </div>
  )
}
