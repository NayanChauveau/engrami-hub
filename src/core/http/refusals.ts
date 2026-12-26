import { RequestError, privateHeaders } from './request-guards'

/** A refusal every route of a site answers the same way: its status, its code, a wait if any. */
export interface Refusal {
  status: number
  code: string
  /** Seconds before asking again (Retry-After), for a limit. */
  retryAfter?: number
}

/** What a brick adds to the common refusals (orders: too many requests in an hour). */
export type RefusalOf = (error: unknown) => Refusal | null

const guarded = { origin: 403, too_large: 413, invalid_request: 400 } as const

/** The refusals of the core itself: a request the guards stopped, a body that is not JSON. */
const coreRefusal: RefusalOf = (error) =>
  error instanceof RequestError
    ? { status: guarded[error.code], code: error.code }
    : error instanceof SyntaxError
      ? { status: 400, code: 'invalid_request' }
      : null

/**
 * What every route refuses the same way, whatever its module: the core's refusals, then those the
 * bricks of the site add (`more`), answered with the private headers. Null for anything else: the
 * module answers its own errors, hands this the rest, and rethrows what is still unknown.
 */
export function refusalResponse(error: unknown, ...more: readonly RefusalOf[]): Response | null {
  let refusal: Refusal | null = null
  for (const read of [coreRefusal, ...more]) {
    refusal = read(error)
    if (refusal) break
  }
  if (!refusal) return null
  return Response.json(
    { error: refusal.code },
    {
      status: refusal.status,
      headers: {
        ...privateHeaders,
        ...(refusal.retryAfter ? { 'Retry-After': String(refusal.retryAfter) } : {}),
      },
    },
  )
}
