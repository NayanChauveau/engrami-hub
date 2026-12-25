import { privateHeaders } from '@/core/http/request-guards'
import {
  DELETION_BLOCKED,
  type DeletionAccount,
  type DeletionBlocker,
} from '../../application/deletion-guard'
import { deletionBlockedError } from '../../paths'

/** What the guard reads: the signed-in account, what blocks it, and where its pages are. */
export interface DeletionGuardDeps {
  signedIn(headers: Headers): Promise<DeletionAccount | null>
  blockers(account: DeletionAccount, locale: string): Promise<readonly DeletionBlocker[]>
  /** The visitor's language, from the page the request returns to (`callbackURL`). */
  locale(callbackURL: string | null): string
  accountPath(locale: string): string
}

const isRequest = (request: Request) =>
  request.method === 'POST' && new URL(request.url).pathname.endsWith('/delete-user')
const isLink = (request: Request) =>
  request.method === 'GET' && new URL(request.url).pathname.endsWith('/delete-user/callback')

async function bodyCallbackURL(request: Request): Promise<string | null> {
  try {
    const body: unknown = await request.clone().json()
    const value: unknown =
      typeof body === 'object' && body !== null ? Reflect.get(body, 'callbackURL') : undefined
    return typeof value === 'string' ? value : null
  } catch {
    return null
  }
}

/**
 * A deletion asked for (`POST /delete-user`, the email or, from the app, its token) or confirmed
 * (`GET /delete-user/callback`, the link) while something still stops it: refused before Better
 * Auth runs, so no email leaves and the link stays unused. The request gets 409 with the reasons
 * (`code`, `blockers`); the link lands on the account page, which lists them. `undefined` for any
 * other request, or when nothing blocks: Better Auth answers as before (no session included).
 */
export async function refusedDeletion(
  request: Request,
  deps: DeletionGuardDeps,
): Promise<Response | undefined> {
  if (!isRequest(request) && !isLink(request)) return undefined
  const account = await deps.signedIn(request.headers)
  if (!account) return undefined
  const callbackURL = isLink(request)
    ? new URL(request.url).searchParams.get('callbackURL')
    : await bodyCallbackURL(request)
  const locale = deps.locale(callbackURL)
  const blockers = await deps.blockers(account, locale)
  if (blockers.length === 0) return undefined
  if (isLink(request))
    return new Response(null, {
      status: 302,
      headers: {
        ...privateHeaders,
        Location: `${deps.accountPath(locale)}?error=${deletionBlockedError}`,
      },
    })
  return Response.json(
    { code: DELETION_BLOCKED, message: 'Account deletion blocked', blockers },
    { status: 409, headers: privateHeaders },
  )
}
