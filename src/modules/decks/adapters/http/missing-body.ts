import { boundedBody, RequestError } from '@/core/http/request-guards'

/**
 * The largest "missing" query body (8 MiB, `requests.bodyLimits` of site.config.json): 50 000
 * entries take about 5 MB.
 */
export const MAX_MISSING_BODY_BYTES = 8_388_608

/**
 * The body of a "missing" query, read and parsed only when the thunk is called: the use case calls
 * it once the token passed, so a wrong token is answered without reading a byte. `undefined` for
 * no body or not JSON (the query's check refuses it); a body over `max` rejects with the kit's
 * `RequestError` `too_large`, which the route turns into a 413.
 */
export function missingQueryBody(
  request: Request,
  max: number = MAX_MISSING_BODY_BYTES,
): () => Promise<unknown> {
  return async () => {
    let raw: Buffer
    try {
      raw = await boundedBody(request, max)
    } catch (error) {
      if (error instanceof RequestError && error.code !== 'too_large') return undefined
      throw error
    }
    if (raw.length === 0) return undefined
    try {
      return JSON.parse(raw.toString('utf8')) as unknown
    } catch {
      return undefined
    }
  }
}
