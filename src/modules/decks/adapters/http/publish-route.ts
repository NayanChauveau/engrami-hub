import { Readable } from 'node:stream'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { getPayload } from 'payload'
import config from '@payload-config'
import { privateHeaders } from '@/core/http/request-guards'
import { uploadRoute } from '@/core/http/upload-route'
import { logger } from '@/core/logger'
import type { PublishBody } from '../../application/publish'
import { UploadAborted } from '../files/workspace'
import { publishEdition } from '../../server'

/** The headers of every publish API answer (also media-routes.ts). */
export const headers = (extra: Record<string, string> = {}) => ({
  ...privateHeaders,
  'X-Content-Type-Options': 'nosniff',
  ...extra,
})

/** The token of `Authorization: Bearer <token>`, or '' (refused as any wrong token). */
export function bearer(request: Request): string {
  const match = /^Bearer[ ]+(\S+)\s*$/i.exec(request.headers.get('authorization') ?? '')
  return match?.[1] ?? ''
}

/** The declared `Content-Length`, or `null` when absent or not a number. */
export function declaredLength(request: Request): number | null {
  const raw = request.headers.get('content-length')
  if (raw === null || !/^\d+$/.test(raw.trim())) return null
  return Number(raw.trim())
}

/** The answer to a failure of the hub itself: no stack, no server path. */
export const serverError = (): PublishBody => ({
  status: 'rejected',
  version: '',
  notes: 0,
  warnings: [],
  errors: [{ where: 'server', message: 'The hub could not process this upload. Try again later.' }],
})

/**
 * `POST /api/publish/<edition>`: a deck's CI sends one compiled edition as a tar.gz body, with the
 * deck's publish token. Always answers JSON in the shape the Engrami Action reads, never a stack
 * or a server path. Not subject to the site's maintenance: authors publish before the site opens.
 */
async function publish(
  request: Request,
  context: { params: Promise<{ edition: string }> },
): Promise<Response> {
  const { edition } = await context.params
  try {
    const payload = await getPayload({ config })
    const body = request.body
      ? Readable.fromWeb(request.body as unknown as NodeReadableStream<Uint8Array>)
      : null
    // A client that goes away before the body is read (for instance while waiting for a publish
    // slot) must not crash the process with an unhandled 'error': the workspace sees `errored`.
    body?.on('error', () => undefined)
    const result = await publishEdition(payload, {
      token: bearer(request),
      edition,
      archive: { body, declaredLength: declaredLength(request) },
    })
    return Response.json(result.body, {
      status: result.httpStatus,
      headers: headers(
        result.retryAfter === undefined ? {} : { 'Retry-After': String(result.retryAfter) },
      ),
    })
  } catch (error) {
    // The token never reaches the logs: only the edition and the error.
    if (error instanceof UploadAborted) {
      // The workspace was cleaned up; the client is gone, the answer is a formality.
      logger.warn({ edition: edition.slice(0, 100), cause: error.code }, 'publish_upload_aborted')
      return Response.json(
        {
          ...serverError(),
          errors: [{ where: 'archive', message: 'The upload was interrupted.' }],
        },
        { status: 400, headers: headers() },
      )
    }
    logger.error({ err: error, edition: edition.slice(0, 100) }, 'publish_failed')
    return Response.json(serverError(), { status: 500, headers: headers() })
  }
}

/**
 * Served at /api/envois/publish/<edition> (requests.streamRoutes of site.config.json), the public
 * /api/publish/<edition> rewritten there by Traefik: the body is never buffered by Next.js nor the
 * proxy, and uploadRoute counts it as it is read, within the declared limit.
 */
export const POST = uploadRoute(publish)
