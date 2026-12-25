import { withPayload } from '@payloadcms/next/withPayload'

const noindex = { key: 'X-Robots-Tag', value: 'noindex, nofollow' }
const security = [
  // HTTPS is enforced by Traefik in production; browsers ignore HSTS on plain-HTTP localhost.
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  },
]
// Baseline for every response but the card previews. The HTML pages (site and administration) also
// get the full policy, with a nonce per request, from src/proxy.ts (src/core/http/csp.ts); browsers
// enforce both.
// Engrami hub (known in .starter.json, to carry into the starter as a site setting): a header set
// here replaces the one a route sets, so the baseline skips the card previews (/preview/…, their
// own sandboxed policy, src/modules/decks/adapters/http/preview-route.ts) and the decks' files
// (/d/…) get their policy here (an SVG or HTML file of a deck never runs on the hub's origin).
const baselinePolicy = {
  key: 'Content-Security-Policy',
  value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'",
}

export default withPayload({
  // No "X-Powered-By: Next.js, Payload" (withPayload adds it unless this is false).
  poweredByHeader: false,
  experimental: {
    globalNotFound: true,
    // src/proxy.ts sees every path but a form with files (a stage's access code,
    // src/core/http/stage-access.ts): Next.js buffers each body it sees, before the route, and
    // passes a cut body on without an error. 1 MB, PROXY_BODY_BYTES of src/core/http/proxy.ts,
    // which refuses a longer one with 413; a form with files skips the proxy and is read by its
    // route within its own limit (a security audit, 8 December 2026: 64 MB per request, on any path).
    proxyClientMaxBodySize: '1mb',
    // next dev's filesystem cache (Turbopack): kept by `pnpm dev`, off in the test suite
    // (NEXT_DEV_FILE_CACHE=off, tests/run.mjs), whose every run builds in a folder of its own: it
    // was never read again, and wrote and compacted it for a minute in the middle of the browser
    // journeys at 4 CPU (first real Linux rehearsal, 15 December 2026).
    turbopackFileSystemCacheForDev: process.env['NEXT_DEV_FILE_CACHE'] !== 'off',
  },
  // The Docker build sets NEXT_OUTPUT=standalone: the web image then ships only the traced server
  // files (no build tooling). Local and test builds keep the regular `.next` output for `next start`.
  // The server runs the compiled chunks: the project's own sources picked up by the trace are
  // removed from the output by the Dockerfile, never here. Next.js matches the patterns of
  // outputFileTracingExcludes anywhere in a path: 'src/**/*' also dropped the src/ folder of
  // packages (restructure, used by @react-pdf/renderer), and every route of the file that imports
  // them answered 500 in the image (pré-prod, 8 décembre 2026).
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' } : {}),
  typescript: { tsconfigPath: process.env.NEXT_TSCONFIG_PATH || 'tsconfig.json' },
  distDir: process.env.NEXT_DIST_DIR || '.next',
  async headers() {
    return [
      { source: '/:path*', headers: security },
      { source: '/:path((?!preview/).*)', headers: [baselinePolicy] },
      {
        source: '/d/:path*',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: "default-src 'none'; frame-ancestors 'none'; sandbox",
          },
        ],
      },
      // Never indexed, whatever PUBLIC_INDEXING says.
      { source: '/admin/:path*', headers: [noindex] },
      { source: '/admin', headers: [noindex] },
      // Set-password links (forgotten password, invitation, TOTP reset) carry the token in the path:
      // never in the Referer of the page's own requests (which Traefik logs), never cached.
      {
        source: '/admin/reset/:path*',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Cache-Control', value: 'no-store' },
        ],
      },
      // API responses (JSON, uploaded files) are never pages: nothing in them may run or load.
      {
        source: '/api/:path*',
        headers: [
          noindex,
          {
            key: 'Content-Security-Policy',
            value: "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; sandbox",
          },
        ],
      },
      {
        source: '/:locale/commande/acces',
        headers: [noindex, { key: 'Referrer-Policy', value: 'no-referrer' }],
      },
      {
        source: '/:locale/commande/suivi/:path*',
        headers: [
          noindex,
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Cache-Control', value: 'private, no-store' },
        ],
      },
    ]
  },
})
