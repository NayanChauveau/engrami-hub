import siteConfig from '../../../../../site.config.json'
import { getPayload } from 'payload'
import { splitLinkState, type CallbackResult } from '../../application/github-links'
import { isLocale } from '@/core/i18n/locales'
import { authorDeckPath, authorSpacePath } from '../../paths'
import { githubLinks } from '../../composition'
import { payloadDecksStore } from '../payload/store'
import { displayedCustomerFrom } from '../../ui/displayed-customer'

/** The headers of the callback's redirect: nothing of it is kept, and no address leaks onwards. */
const redirectHeaders = (location: string) => ({
  Location: location,
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
})

const positiveInteger = (value: string | null): number | null => {
  const number = value !== null && /^\d{1,15}$/.test(value) ? Number(value) : null
  return number !== null && number > 0 ? number : null
}

/** The site's default language (`identity.defaultLocale` of site.config.json). */
const DEFAULT_LOCALE = siteConfig.identity.defaultLocale

/** The language of the author's browser, for where to send them back (the callback has no path). */
const localeOf = (request: Request): string =>
  /^en/i.test(request.headers.get('accept-language') ?? '') ? 'en' : DEFAULT_LOCALE

/**
 * `GET /api/decks/github/callback?code&installation_id&state`: where GitHub sends the author back
 * after installing the Engrami App (or authorizing it). The signed-in customer must be the one the
 * state was made for. Answers with a 303 to the deck's page in the author space, with `?github=`
 * `linked`, `pick` (plus the state, which then names the repositories to choose from) or
 * `error-<code>`. A 404 while the App is not configured. Nothing here is logged: the code and the
 * state are credentials.
 */
export function createGithubRoutes(deps: {
  /** The use cases, or null when the feature is off. */
  links: () => Promise<{ callback: (...args: CallbackArgs) => Promise<CallbackResult> } | null>
  /** The signed-in customer, or null. */
  customer: (request: Request) => Promise<number | null>
  /** The public id of a deck (by record id), or null. */
  deckId: (deck: number) => Promise<string | null>
  /** The site is in maintenance: visitors are kept out. */
  blocked: (request: Request) => Promise<boolean>
}) {
  async function callback(request: Request): Promise<Response> {
    const links = await deps.links()
    if (!links) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
    const query = new URL(request.url).searchParams
    // The page's language travels in the state (splitLinkState); the browser's for an older one.
    const { locale: started, token: state } = splitLinkState(query.get('state') ?? '')
    const locale = started !== null && isLocale(started) ? started : localeOf(request)
    const space = authorSpacePath(locale)
    const see = (location: string) =>
      new Response(null, { status: 303, headers: redirectHeaders(location) })
    if (await deps.blocked(request)) return see(space)
    const customer = await deps.customer(request)
    // Signed out: the author space sends them to sign in; the state stays unused.
    if (customer === null) return see(space)
    const code = query.get('code') ?? ''
    // GitHub's own refusal (the author declined the authorization) or a request without a state.
    if (query.has('error')) return see(`${space}?github=error-denied`)
    if (!state || !code) return see(`${space}?github=error-state`)
    const result = await links.callback(customer, {
      code,
      installation: positiveInteger(query.get('installation_id')),
      state,
    })
    const deck =
      'linked' in result ? result.linked.deck : 'pick' in result ? result.pick.deck : result.deck
    const deckId = deck === null ? null : await deps.deckId(deck)
    const page = deckId === null ? space : authorDeckPath(locale, deckId)
    if ('linked' in result) return see(`${page}?github=linked`)
    if ('pick' in result) return see(`${page}?github=pick&state=${encodeURIComponent(state)}`)
    return see(`${page}?github=error-${result.error}`)
  }
  return { callback }
}

type CallbackArgs = [
  customer: number,
  input: { code: string; installation: number | null; state: string },
]

// The site's configuration and Payload are imported when asked (as the tags route does): the unit
// tests build the routes with their own services.
const sitePayload = async () => getPayload({ config: (await import('@payload-config')).default })
const routes = createGithubRoutes({
  links: async () => githubLinks(await sitePayload()),
  customer: async (request) => displayedCustomerFrom(await sitePayload(), request.headers),
  deckId: async (deck) =>
    (await payloadDecksStore(await sitePayload()).deckById(deck))?.deckId ?? null,
  // A route handler gives its own address (the proxy does not run on /api).
  blocked: async (request) =>
    (await (await import('@/core/http/maintenance')).maintenanceState(request.headers, request.url))
      .visitorBlocked,
})

export const { callback: GET } = routes
