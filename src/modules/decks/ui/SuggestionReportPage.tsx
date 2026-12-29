import { catalogueMessages } from '../catalogue-messages'
import { suggestionReportView } from '../server'
import { reportSuggestionAction } from './actions'
import { param, publicMetadata, publicPage } from './public-shell'
import { sitePayload } from './session'
import { SuggestionReportView, type SuggestionReportState } from './SuggestionReportView'

interface Props {
  params: Promise<{ locale: string; id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

/** A serial id in the address, or null (anything else is an invalid link). */
const idOf = (segment: string): number | null =>
  /^[1-9]\d{0,9}$/.test(segment) && Number(segment) <= 2_147_483_647 ? Number(segment) : null

/**
 * Never indexed, and never leaks the address (its `t` is the proof of having read the issue):
 * the page sends no referrer.
 */
export async function generateMetadata({ params }: Props) {
  const { locale } = await params
  const metadata = await publicMetadata(locale, (locale) => ({
    title: catalogueMessages[locale].suggestionReport.pageTitle,
    indexable: false,
  }))
  return { ...metadata, referrer: 'no-referrer' as const }
}

/**
 * `/{locale}/suggestions/signaler/<id>?t=<token>`: the target of the issue's « Signaler un abus »
 * link. No account: the token is the proof. A wrong or missing token and an unknown id show the
 * same neutral « Lien invalide » page (no oracle on which ids exist).
 */
export default async function SuggestionReportPage({ params, searchParams }: Props) {
  const { locale, id: rawId } = await params
  const query = await searchParams
  return publicPage(locale, async (locale) => {
    const id = idOf(rawId)
    const token = param(query['t']) ?? ''
    let state: SuggestionReportState = { kind: 'invalid' }
    if (id !== null && token !== '') {
      const facts = await suggestionReportView(await sitePayload(), id, token)
      if (facts) state = { kind: 'form', id, token, ...facts }
    }
    return <SuggestionReportView locale={locale} state={state} report={reportSuggestionAction} />
  })
}
