import { NextResponse, type NextRequest } from 'next/server'
import { site } from '../site'
import { activeAnalytics } from './analytics'
import { DEFAULT_BODY_BYTES, bodyLimitFor } from './body-limits.mjs'
import { activeErrorTracking } from '../errors/tracking'
import {
  CSP_REPORT_PATH,
  contentSecurityPolicy,
  createNonce,
  framesFor,
  opensStripeConnect,
} from './csp'
import {
  ACCESS_COOKIE,
  ACCESS_HEADER,
  ACCESS_PATH,
  WrongCodes,
  accessCookie,
  accessPagePath,
  clientAddress,
  openWithoutCode,
  safeNext,
  stageAccess,
  validCookie,
  type StageAccess,
} from './stage-access'

/** Server-rendered pages without params (not-found) read the language from this request header. */
export const LOCALE_HEADER = 'x-site-locale'
/** payload-totp redirects to its setup or verify view from this header; never trusted from the client. */
export const PATHNAME_HEADER = 'x-pathname'

/**
 * A Server Action id as Next.js makes them: 42 hexadecimal characters. Scanners post a fake
 * `Next-Action` ("x", "0"…) to any page; Next.js refuses it but logs an error each time, which
 * would hide the real ones. Refused here first, with nothing logged.
 */
const SERVER_ACTION_ID = /^[0-9a-f]{42}$/i

/**
 * What the proxy did before it saw every path (src/proxy.ts matched these only): the pages of each
 * language, the administration, and any request carrying a Server Action. Everything else goes
 * on untouched, as it did, unless a preproduction stage's access code stops it first.
 */
export function pageOrAction(pathname: string, headers: Headers): boolean {
  return /^\/(fr|en|admin)(\/|$)/.test(pathname) || headers.get('next-action') !== null
}

/**
 * The largest body the proxy lets through: `experimental.proxyClientMaxBodySize` of
 * next.config.mjs. Next.js would cut a longer one without a word; it is refused here instead.
 */
export const PROXY_BODY_BYTES = DEFAULT_BODY_BYTES

const noStore = { 'Cache-Control': 'no-store' }
/** Why the access page shows again, and the time to try again when one must wait. */
interface Refused {
  reason: 'code' | 'attente' | 'ferme'
  until: number | null
}
const reasons = { code: 'code', address: 'attente', everyone: 'ferme' } as const
const wrongCodes = new WrongCodes()

/** Back to the access page, in the request's language, with why and where to go next. */
function toAccessPage(request: NextRequest, refusal: Refused | null, next: string) {
  const locale = request.nextUrl.pathname.startsWith('/en') ? 'en' : 'fr'
  const url = new URL(accessPagePath(locale), request.nextUrl.origin)
  if (refusal) url.searchParams.set('erreur', refusal.reason)
  if (refusal?.until) url.searchParams.set('reessai', String(refusal.until))
  if (next !== '/') url.searchParams.set('suite', next)
  return NextResponse.redirect(url, { status: 303, headers: noStore })
}

/** In through a right code: the cookie, then the page asked, without the code in its address. */
function letIn(access: StageAccess, target: URL, now: number) {
  const cookie = accessCookie(access, now)
  const response = NextResponse.redirect(target, { status: 303, headers: noStore })
  response.cookies.set(ACCESS_COOKIE, cookie.value, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: cookie.maxAge,
  })
  return response
}

/**
 * The access code of a preproduction stage (src/core/http/stage-access.ts): null lets the request
 * go on; otherwise the answer. Production, and any server that is no such stage, never stops here.
 */
export async function stageGate(
  request: NextRequest,
  access: StageAccess | null = stageAccess(process.env),
  now = Date.now(),
): Promise<NextResponse | null> {
  if (!access) return null
  const { pathname, searchParams } = request.nextUrl
  const address = clientAddress(request.headers)
  const typed = (code: string | null): Refused | null => {
    const { refused, until } = wrongCodes.check(address, code, access, now)
    return refused ? { reason: reasons[refused], until } : null
  }
  // The form of the access page.
  if (pathname === ACCESS_PATH && request.method === 'POST') {
    const form = await request.formData().catch(() => null)
    const field = (name: string) => {
      const value = form?.get(name)
      return typeof value === 'string' ? value : ''
    }
    const next = safeNext(field('suite'))
    const refused = typed(field('code'))
    return refused
      ? toAccessPage(request, refused, next)
      : letIn(access, new URL(next, request.nextUrl.origin), now)
  }
  // A link with the code (a QR at a demo): in, and the code leaves the address.
  const openPaths = site.stageAccess?.openPaths ?? []
  const linked = searchParams.get('code')
  if (linked !== null && request.method === 'GET' && !openWithoutCode(pathname, openPaths)) {
    const target = new URL(request.nextUrl)
    target.searchParams.delete('code')
    const refused = typed(linked)
    return refused
      ? toAccessPage(request, refused, safeNext(target.pathname + target.search))
      : letIn(access, target, now)
  }
  if (openWithoutCode(pathname, openPaths)) return null
  if (validCookie(access, request.cookies.get(ACCESS_COOKIE)?.value, now)) return null
  // The stage's app: the code in a header of every request and image.
  // Its own count, apart from the typed codes (ENV-005): a wrong code repeated by the app never
  // blocks the browser of the same address. Refused, the 404 says so, and nothing of the code.
  const header = request.headers.get(ACCESS_HEADER)
  if (header !== null) {
    if (wrongCodes.check(address, header, access, now, 'app').refused === null) return null
    return new NextResponse(null, {
      status: 404,
      headers: { ...noStore, [ACCESS_HEADER]: 'refused' },
    })
  }
  // A page asked in a browser goes to the access page; anything else does not exist.
  const page =
    request.method === 'GET' && (request.headers.get('accept') ?? '').includes('text/html')
  if (page && !pathname.startsWith('/api/'))
    return toAccessPage(request, null, safeNext(pathname + request.nextUrl.search))
  return new NextResponse(null, { status: 404, headers: noStore })
}

/**
 * The site's proxy (src/proxy.ts sends it every path but a form with files): a body over
 * `PROXY_BODY_BYTES` refused, then a preproduction stage's access code, then the pages and actions
 * dressed as before (`proxy`); any other path goes on untouched.
 */
export async function siteProxy(request: NextRequest) {
  // 1 MB, or the path's own limit (site.config.json requests.bodyLimits).
  const limit = bodyLimitFor(request.nextUrl.pathname, site.requests?.bodyLimits)
  if (Number(request.headers.get('content-length') ?? 0) > limit)
    return new NextResponse(null, { status: 413, headers: noStore })
  const gate = await stageGate(request)
  if (gate) return gate
  if (!pageOrAction(request.nextUrl.pathname, request.headers)) return NextResponse.next()
  return proxy(request)
}

/** A page or an action: refuses a forged Server Action, sets the language, the nonce and the CSP. */
export function proxy(request: NextRequest) {
  const action = request.headers.get('next-action')
  if (action !== null && !SERVER_ACTION_ID.test(action))
    return new NextResponse(null, { status: 400, headers: { 'Cache-Control': 'no-store' } })
  const headers = new Headers(request.headers)
  const { pathname } = request.nextUrl
  headers.set(PATHNAME_HEADER, pathname)
  headers.set(LOCALE_HEADER, pathname.startsWith('/en') ? 'en' : 'fr')
  // Next.js takes the nonce from this request header and adds it to the page's scripts.
  const policy = contentSecurityPolicy({
    nonce: createNonce(),
    admin: pathname === '/admin' || pathname.startsWith('/admin/'),
    dev: process.env.NODE_ENV === 'development',
    analytics: activeAnalytics(site, process.env.NODE_ENV)?.host ?? null,
    errorTracking: activeErrorTracking(site, process.env)?.origin ?? null,
    stripeConnect: opensStripeConnect(pathname, site.csp?.stripeConnectPages),
    frames: framesFor(pathname, site.csp?.framePages),
  })
  headers.set('Content-Security-Policy', policy)
  const response = NextResponse.next({ request: { headers } })
  response.headers.set('Content-Security-Policy', policy)
  response.headers.set('Reporting-Endpoints', `csp="${CSP_REPORT_PATH}"`)
  return response
}
