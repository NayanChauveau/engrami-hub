import { NextRequest } from 'next/server'
import { site } from '../site'
import { stageGate } from './proxy'

/**
 * The routes that read their own body (refonte du kit, routes « lues en flux », 25 December 2026):
 * every route under /api/envois/ skips the proxy, whatever its body (src/proxy.ts), so that Next.js
 * never buffers it; each is declared in site.config.json (`requests.streamRoutes`, its path and its
 * limit in bytes, with no cap above them) and wraps its handlers with `uploadRoute`, which does
 * what the proxy no longer does: a preproduction stage's access code, and a body counted as it is
 * read (413 past the limit). A route under /api/envois/ that is not declared answers 404
 * (tests/upload-routes.test.ts checks every route file of the folder).
 */
export const UPLOAD_PREFIX = '/api/envois/'

export interface StreamRoute {
  /** Under /api/envois/; the declared path and what is under it (a dynamic segment: its prefix). */
  path: string
  /** The largest body read, in bytes, counted as it arrives. */
  maxBytes: number
  /** A public address Traefik rewrites to this path (/api/publish → /api/envois/publish). */
  public?: string | undefined
}

const noStore = { 'Cache-Control': 'no-store' }

/** The declared route of a path under /api/envois/, or null. */
export function streamRouteFor(
  pathname: string,
  routes: readonly StreamRoute[] = site.requests?.streamRoutes ?? [],
): StreamRoute | null {
  if (!pathname.startsWith(UPLOAD_PREFIX)) return null
  return routes.find(({ path }) => pathname === path || pathname.startsWith(`${path}/`)) ?? null
}

/**
 * `body`, counted as it is read: past `max` bytes, the stream fails and `exceeded()` says so (the
 * handler may read it through formData(), text() or a pipe: the size is the stream's to stop).
 */
export function limitedBody(body: ReadableStream<Uint8Array>, max: number) {
  let size = 0
  let over = false
  const stream = body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength
        if (size > max) {
          over = true
          controller.error(new Error('too_large'))
          return
        }
        controller.enqueue(chunk)
      },
    }),
  )
  return { stream, exceeded: () => over }
}

/** What a route receives: under `next start`, not always this runtime's own Request. */
export interface IncomingRequest {
  url: string
  method: string
  headers: {
    get(name: string): string | null
    forEach(fn: (value: string, name: string) => void): void
  }
  body: ReadableStream<Uint8Array> | null
}

/**
 * The same request, rebuilt from its parts with `body` (the counted stream): `new Request(request,
 * …)` reads the private state of the request it copies, which a request made by another copy of
 * undici (Next.js's own, under `next start`) does not have: « Cannot read private member #state »,
 * a 500 on every upload (série 7 d'un site du kit, 25 December 2026).
 */
export function rebuiltRequest(
  request: IncomingRequest,
  body: ReadableStream<Uint8Array> | null,
): Request {
  return new Request(request.url, {
    method: request.method,
    headers: copiedHeaders(request.headers),
    body,
    duplex: 'half',
  } as RequestInit)
}

function copiedHeaders(source: IncomingRequest['headers']): Headers {
  const headers = new Headers()
  source.forEach((value, name) => {
    headers.append(name, value)
  })
  return headers
}

/**
 * Wraps a route handler under /api/envois/: undeclared, 404; a preproduction stage's access code;
 * a declared length over the limit, 413 before anything is read; then the handler, given the same
 * request with its body counted (413 if it runs over while read). `routes` and `gate` for tests.
 */
export function uploadRoute<Context>(
  handler: (request: Request, context: Context) => Promise<Response> | Response,
  options: {
    routes?: readonly StreamRoute[]
    gate?: (request: NextRequest) => Promise<Response | null>
  } = {},
) {
  return async (incoming: Request | IncomingRequest, context: Context): Promise<Response> => {
    const request = incoming as IncomingRequest
    const route = streamRouteFor(new URL(request.url).pathname, options.routes)
    if (!route) return new Response(null, { status: 404, headers: noStore })
    // The access code reads the address, the method and the headers, never the body: a copy
    // without it, so that the body stays whole for the handler.
    const asked = new NextRequest(request.url, {
      method: request.method,
      headers: copiedHeaders(request.headers),
    })
    const gated = await (options.gate ?? stageGate)(asked)
    if (gated) return gated
    if (Number(request.headers.get('content-length') ?? 0) > route.maxBytes)
      return new Response(null, { status: 413, headers: noStore })
    if (!request.body) return handler(rebuiltRequest(request, null), context)
    const { stream, exceeded } = limitedBody(request.body, route.maxBytes)
    const counted = rebuiltRequest(request, stream)
    try {
      const response = await handler(counted, context)
      return exceeded() ? new Response(null, { status: 413, headers: noStore }) : response
    } catch (error) {
      if (exceeded()) return new Response(null, { status: 413, headers: noStore })
      throw error
    }
  }
}
