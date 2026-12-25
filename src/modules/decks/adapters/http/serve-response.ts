import { logger } from '@/core/logger'
import { FETCH_HEADER } from '../../domain/stats'
import type { ServeRequest, ServeResult } from '../../application/serve'
import { contentDisposition, etagMatches, etagOf, ifNoneMatchOf, mediaType } from './serve-headers'

/**
 * Nothing served here may run, load or be framed, whatever its type (an SVG with a script). Also
 * set for `/d/:path*` in next.config.mjs, whose headers take precedence over a route's.
 */
const CSP = "default-src 'none'; frame-ancestors 'none'; sandbox"
const SHORT = 'public, max-age=300'
const IMMUTABLE = 'public, max-age=31536000, immutable'
const always = { 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': CSP }

const ERRORS = { 404: 'not_found', 410: 'gone', 500: 'server_error' } as const

/** A bare JSON error: the same for every unknown handle, deck, edition or file. */
const failure = (status: keyof typeof ERRORS) =>
  Response.json(
    { error: ERRORS[status] },
    { status, headers: { ...always, 'Cache-Control': 'no-store' } },
  )

/**
 * The segments after `/d/`, each percent-decoded once (`a%20b.png` → `a b.png`), from the request
 * path itself. A segment that is not valid percent-encoded UTF-8 makes the whole address unknown.
 * These strings are only compared with stored names: no filesystem path is ever built from them.
 */
function segments(request: Request): string[] | null {
  const parts = new URL(request.url).pathname.split('/')
  if (parts[0] !== '' || parts[1] !== 'd') return null
  try {
    return parts.slice(2).map((part) => decodeURIComponent(part))
  } catch {
    return null
  }
}

type Found = Exclude<ServeResult, { kind: 'missing' } | { kind: 'gone' }>

function headersOf(result: Found): Record<string, string> {
  const headers: Record<string, string> = {
    ...always,
    ETag: etagOf(result.sha256),
    'Cache-Control': result.kind === 'blob' && result.file === 'media' ? IMMUTABLE : SHORT,
  }
  if (result.noindex) headers['X-Robots-Tag'] = 'noindex'
  if (result.kind === 'blob' && result.file === 'media') {
    headers['Content-Type'] = mediaType(result.filename)
    headers['Content-Disposition'] = contentDisposition(result.filename)
    // The isolated card preview (an opaque origin) loads these files.
    headers['Cross-Origin-Resource-Policy'] = 'cross-origin'
  } else {
    headers['Content-Type'] = 'application/json; charset=utf-8'
  }
  return headers
}

/** What answering needs from outside: the use case and the blob's bytes (fakes in tests). */
export interface ServeIo {
  serve: (request: ServeRequest) => Promise<ServeResult>
  /** The blob's content as a stream; rejects when it cannot be opened. */
  open: (sha256: string) => Promise<ReadableStream<Uint8Array>>
}

export async function serveResponse(
  request: Request,
  head: boolean,
  io: ServeIo,
): Promise<Response> {
  const parts = segments(request)
  const [handle, deckId, ...path] = parts ?? []
  if (handle === undefined || deckId === undefined) return failure(404)
  try {
    // An empty or whitespace-only If-None-Match counts as absent. A HEAD is never counted: no client.
    const ifNoneMatch = ifNoneMatchOf(request.headers.get('if-none-match'))
    const client = head
      ? undefined
      : {
          userAgent: request.headers.get('user-agent'),
          fetchHeader: request.headers.get(FETCH_HEADER),
          ifNoneMatch,
        }
    const result = await io.serve({
      handle,
      deckId,
      path,
      ...(client ? { client } : {}),
    })
    if (result.kind === 'missing') return failure(404)
    if (result.kind === 'gone') return failure(410)

    const headers = headersOf(result)
    // A 304 counts like a 200: the add-on's `check` is mostly one.
    if (etagMatches(ifNoneMatch, headers['ETag'] ?? '')) {
      if (result.kind === 'blob') result.served()
      return new Response(null, { status: 304, headers })
    }

    // Next.js drops a route's Content-Length and sends the body chunked (send-response.ts).
    if (result.kind === 'text')
      return new Response(head ? null : result.text, { status: 200, headers })
    if (head) return new Response(null, { status: 200, headers })

    // Counted once the blob is open: a missing or unreadable blob is a 500, not a fetch.
    const body = await io.open(result.sha256)
    result.served()
    return new Response(body, { status: 200, headers })
  } catch (error) {
    // No path or stack in the answer; the log has the error, not the request's full address.
    logger.error({ err: error, handle: handle.slice(0, 30) }, 'serve_failed')
    return failure(500)
  }
}
