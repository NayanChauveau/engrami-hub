import { boundedBody, privateHeaders, RequestError } from '@/core/http/request-guards'
import { logger } from '@/core/logger'
import { refused } from '../../application/publish'

/** The largest exchange body (the OIDC token is a few KiB): 16 KiB, read as a bounded stream. */
export const MAX_PUBLISH_TOKEN_BODY_BYTES = 16 * 1024

/** What the route needs of the use case: the real one is `exchangePublishToken`. */
export type Exchange = (input: {
  oidc: unknown
  deck: unknown
}) => Promise<{ httpStatus: number; body: unknown; retryAfter?: number }>

/** The headers of every publish API answer (as `headers()` of publish-route.ts). */
const headers = (extra: Record<string, string> = {}) => ({
  ...privateHeaders,
  'X-Content-Type-Options': 'nosniff',
  ...extra,
})

/** The answer to a failure of the hub itself: no stack, no server path (as publish-route.ts). */
const serverError = (
  where = 'server',
  message = 'The hub could not process this upload. Try again later.',
) => refused(400, [{ where, message }]).body

const answer = (result: { httpStatus: number; body: unknown; retryAfter?: number }) =>
  Response.json(result.body, {
    status: result.httpStatus,
    headers: headers(
      result.retryAfter === undefined ? {} : { 'Retry-After': String(result.retryAfter) },
    ),
  })

const reject = (status: 400 | 413 | 415, where: string, message: string) =>
  Response.json(serverError(where, message), { status, headers: headers() })

/**
 * The route's logic, with the use case injected. Order: media type (415), body read with a hard
 * 16 KiB bound, never trusting `Content-Length` alone (413, nothing parsed), JSON (400), then the
 * use case, whose status, body and `Retry-After` are passed through. A thrown error is a 500 that
 * says nothing of the cause.
 */
export async function handlePublishToken(request: Request, exchange: Exchange): Promise<Response> {
  const type = (request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase()
  if (type !== 'application/json')
    return reject(415, 'request', 'Send the request as application/json.')
  try {
    let raw: Buffer
    try {
      raw = await boundedBody(request, MAX_PUBLISH_TOKEN_BODY_BYTES)
    } catch (error) {
      if (error instanceof RequestError && error.code === 'too_large')
        return reject(413, 'request', 'The request is larger than the hub accepts.')
      if (error instanceof RequestError) return reject(400, 'request', 'The request has no body.')
      throw error
    }
    let input: unknown
    try {
      input = JSON.parse(raw.toString('utf8'))
    } catch {
      return reject(400, 'request', 'The request body is not valid JSON.')
    }
    if (typeof input !== 'object' || input === null || Array.isArray(input))
      return answer(
        refused(400, [
          {
            where: 'request',
            message: 'Send {"oidc": "<GitHub OIDC token>", "deck": "<deck id>"}.',
          },
        ]),
      )
    const { oidc, deck } = input as Record<string, unknown>
    return answer(await exchange({ oidc, deck }))
  } catch (error) {
    // Neither the OIDC token nor a claim reaches the logs.
    logger.error({ err: error }, 'publish_token_failed')
    return Response.json(serverError(), { status: 500, headers: headers() })
  }
}
