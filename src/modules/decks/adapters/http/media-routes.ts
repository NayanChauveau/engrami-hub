import { Readable } from 'node:stream'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { getPayload } from 'payload'
import config from '@payload-config'
import { RequestError } from '@/core/http/request-guards'
import { uploadRoute } from '@/core/http/upload-route'
import { logger } from '@/core/logger'
import { UploadAborted } from '../files/workspace'
import { missingMedia, uploadMedia } from '../../server'
import { missingQueryBody } from './missing-body'
import { bearer, declaredLength, headers, serverError } from './publish-route'

export { MAX_MISSING_BODY_BYTES } from './missing-body'

const answer = (result: { httpStatus: number; body: unknown; retryAfter?: number }) =>
  Response.json(result.body, {
    status: result.httpStatus,
    headers: headers(
      result.retryAfter === undefined ? {} : { 'Retry-After': String(result.retryAfter) },
    ),
  })

const failure = (status: number, where: string, message: string) =>
  Response.json({ ...serverError(), errors: [{ where, message }] }, { status, headers: headers() })

/**
 * `POST /api/publish-missing`: a deck's CI asks which media files (`{"media": [{"sha256", "size"}]}`)
 * the hub does not hold for the deck's author yet, with the deck's publish token. An ordinary JSON
 * route, outside the stream routes: Traefik's rule for `/api/publish` and `/api/publish-media`
 * (`Path(p) || PathPrefix(p/)`) matches neither this path nor anything under it.
 */
export async function publishMissingPOST(request: Request): Promise<Response> {
  try {
    const payload = await getPayload({ config })
    // Read and parsed by the use case only once the token passed: a wrong token is answered
    // without reading the body. Not JSON is refused by the query's check.
    const body = missingQueryBody(request)
    return answer(await missingMedia(payload, { token: bearer(request), body }))
  } catch (error) {
    if (error instanceof RequestError && error.code === 'too_large')
      return failure(413, 'body', 'The query is larger than the hub accepts.')
    // The token never reaches the logs.
    logger.error({ err: error }, 'publish_missing_failed')
    return Response.json(serverError(), { status: 500, headers: headers() })
  }
}

/**
 * `POST /api/publish-media`: a deck's CI sends a tar.gz of media files, each named by its sha256
 * at the archive's root, with the deck's publish token, ahead of a light edition. Same answers and
 * headers as `POST /api/publish/<edition>`.
 */
async function publishMedia(request: Request): Promise<Response> {
  try {
    const payload = await getPayload({ config })
    const body = request.body
      ? Readable.fromWeb(request.body as unknown as NodeReadableStream<Uint8Array>)
      : null
    // A client that goes away while waiting for a slot must not crash the process (publish-route).
    body?.on('error', () => undefined)
    return answer(
      await uploadMedia(payload, {
        token: bearer(request),
        archive: { body, declaredLength: declaredLength(request) },
      }),
    )
  } catch (error) {
    if (error instanceof UploadAborted) {
      logger.warn({ cause: error.code }, 'publish_media_aborted')
      return failure(400, 'archive', 'The upload was interrupted.')
    }
    logger.error({ err: error }, 'publish_media_failed')
    return Response.json(serverError(), { status: 500, headers: headers() })
  }
}

/**
 * Served at /api/envois/publish-media (requests.streamRoutes of site.config.json), the public
 * /api/publish-media rewritten there by Traefik: the body is read as a stream, counted within the
 * declared limit.
 */
export const publishMediaPOST = uploadRoute(publishMedia)
