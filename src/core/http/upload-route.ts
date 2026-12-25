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
 * How far a refused body is still read before its 413 (série 8 d'un site du kit, 25 December 2026):
 * a 413 sent while the client still writes reaches it as a broken pipe (EPIPE), never as the
 * answer. So the route reads and throws away the rest of the body, up to twice its limit and never
 * more than 16 MB past it, then answers; past that bound it answers at once, and the client may
 * see the connection cut. A bound, so that a refused body cannot spend the site's bandwidth.
 */
export const DRAIN_EXTRA_BYTES = 16 * 1024 * 1024
export const drainBound = (max: number) => Math.min(2 * max, max + DRAIN_EXTRA_BYTES)

/**
 * `body`, counted as it is read: past `max` bytes, the stream fails and `exceeded()` says so (the
 * handler may read it through formData(), text() or a pipe: the size is the stream's to stop).
 * `drain()` then reads and throws away what is left, up to drainBound(max): true when the client
 * has sent everything, false when the bound stopped it (the rest is cancelled).
 */
export function limitedBody(body: ReadableStream<Uint8Array>, max: number) {
  const reader = body.getReader()
  let size = 0
  let over = false
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read()
      if (done) {
        controller.close()
        return
      }
      size += value.byteLength
      if (size > max) {
        over = true
        controller.error(new Error('too_large'))
        return
      }
      controller.enqueue(value)
    },
    // The handler gave up reading: the source stays open, for drain() or for the server to close.
  })
  return {
    stream,
    exceeded: () => over,
    drain: () =>
      drainReader(
        reader,
        () => size,
        (n) => (size += n),
        max,
      ),
  }
}

async function drainReader(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  read: () => number,
  add: (bytes: number) => void,
  max: number,
): Promise<boolean> {
  const bound = drainBound(max)
  while (read() <= bound) {
    const { done, value } = await reader.read()
    if (done) return true
    add(value.byteLength)
  }
  await reader.cancel().catch(() => undefined)
  return false
}

/** A whole body read and thrown away, up to drainBound(max): see limitedBody. */
export async function drainBody(body: ReadableStream<Uint8Array> | null, max: number) {
  if (!body) return true
  let size = 0
  return drainReader(
    body.getReader(),
    () => size,
    (n) => (size += n),
    max,
  )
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
    const declared = Number(request.headers.get('content-length') ?? 0)
    if (declared > route.maxBytes) {
      // Read and thrown away within the bound, so that the client reads its 413 (drainBound).
      if (declared <= drainBound(route.maxBytes)) await drainBody(request.body, route.maxBytes)
      else await request.body?.cancel().catch(() => undefined)
      return new Response(null, { status: 413, headers: noStore })
    }
    if (!request.body) return handler(rebuiltRequest(request, null), context)
    const { stream, exceeded, drain } = limitedBody(request.body, route.maxBytes)
    const tooLarge = async () => {
      await drain()
      return new Response(null, { status: 413, headers: noStore })
    }
    const counted = rebuiltRequest(request, stream)
    try {
      const response = await handler(counted, context)
      return exceeded() ? await tooLarge() : response
    } catch (error) {
      if (exceeded()) return await tooLarge()
      throw error
    }
  }
}
