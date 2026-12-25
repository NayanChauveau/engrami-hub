import { uploadRoute, type StreamRoute } from './upload-route'

/**
 * The kit's own route read as a stream, for its tests only: it answers 404 unless the test suite
 * turns it on (KIT_UPLOAD_PROBE=1, tests/run.mjs, production build), so that uploadRoute is tried
 * under `next start`, where Next.js hands a route a request of its own (série 7 d'un site du kit,
 * 25 December 2026: « Cannot read private member #state », a 500 no unit test had seen).
 */
// 1 MB: a body a little over it outlasts the socket's buffers, as a real upload does (drainBound).
export const PROBE_ROUTE: StreamRoute = { path: '/api/envois/sonde-du-kit', maxBytes: 1024 * 1024 }

const counted = uploadRoute(
  async (request: Request) =>
    Response.json(
      { bytes: (await request.arrayBuffer()).byteLength },
      { headers: { 'Cache-Control': 'no-store' } },
    ),
  { routes: [PROBE_ROUTE] },
)

export async function POST(request: Request, context: unknown): Promise<Response> {
  if (process.env['KIT_UPLOAD_PROBE'] !== '1')
    return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
  return counted(request, context)
}
