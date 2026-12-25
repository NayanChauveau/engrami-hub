import { getPayload } from 'payload'
import config from '@payload-config'
import { visitorHeaders } from '@/core/http/visitor-cookies'
import { isLocale, locales } from '@/core/i18n/locales'
import { logger } from '@/core/logger'
import { catalogueMessages } from '../../catalogue-messages'
import { previewCard } from '../../server'
import { customerIdOf, moderatorFrom } from '../payload/access'

/**
 * `GET /preview/<handle>/<deck-id>/<edition>/<note>/<side>`: one side of a preview card, as its own
 * HTML document. The author's template is shown here only, under previewCSP: `sandbox
 * allow-scripts` without allow-same-origin gives it an opaque origin (no cookie, no access to the
 * site's pages), and it loads nothing but the deck's media from the hub. Only the hub's height
 * script runs (pinned by its hash); the card's own scripts are blocked. The deck page frames it in
 * `<iframe sandbox="allow-scripts">`. Next.js sends a configured header over this route's: the
 * site's rule for /preview/ (src/site/headers.mjs) gives the same directives with the hub's origin,
 * and the document's own policy (previewMetaCSP) narrows the media to the edition's.
 */
const NOT_FOUND = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } as const

const missing = () =>
  new Response('Not found', {
    status: 404,
    headers: {
      ...NOT_FOUND,
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  })

/** The five segments after `/preview/`, percent-decoded once, or `null`. */
function segments(request: Request): string[] | null {
  const parts = new URL(request.url).pathname.split('/')
  if (parts[0] !== '' || parts[1] !== 'preview' || parts.length !== 7) return null
  try {
    return parts.slice(2).map((part) => decodeURIComponent(part))
  } catch {
    return null
  }
}

export async function GET(request: Request): Promise<Response> {
  const parts = segments(request)
  if (!parts) return missing()
  const [handle = '', deckId = '', edition = '', index = '', side = ''] = parts
  // The placeholders' language: the deck page's locale, French when it is missing or unknown.
  const asked = new URL(request.url).searchParams.get('locale') ?? ''
  const locale = isLocale(asked) ? asked : locales[0]
  const labels = { lang: locale, ...catalogueMessages[locale].deck.externalMedia }
  try {
    const payload = await getPayload({ config })
    // Read only for a pending deck, which its author alone may preview. As on the deck page, the
    // visitor session only: an administrator's cookie would make the visitor strategy step aside.
    const headers = visitorHeaders(request.headers, payload.config.cookiePrefix)
    const viewer = async () => customerIdOf((await payload.auth({ headers })).user)
    const moderator = () => moderatorFrom(payload, request.headers.get('cookie'))
    const result = await previewCard(payload, {
      handle,
      deckId,
      edition,
      index,
      side,
      labels,
      viewer,
      moderator,
    })
    if (result.kind === 'missing') return missing()
    return new Response(result.html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': result.csp,
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex',
        'Cache-Control': result.public ? 'public, max-age=300' : 'private, no-store',
      },
    })
  } catch (err) {
    logger.error({ err, handle }, 'preview_failed')
    return new Response('Server error', {
      status: 500,
      headers: { ...NOT_FOUND, 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }
}
