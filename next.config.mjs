import { withPayload } from '@payloadcms/next/withPayload'
import { readFileSync } from 'node:fs'
import { readSiteHeaders } from './src/core/http/site-headers.mjs'
import { siteRedirects } from './src/core/http/site-redirects.mjs'
import { checkedBodyLimits, largestBodyLimit } from './src/core/http/body-limits.mjs'
import { sourceMapUpload } from './src/core/errors/source-maps.mjs'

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
  // Baseline for every response. The HTML pages (site and administration) also get the full policy,
  // with a nonce per request, from src/proxy.ts (src/core/http/csp.ts); browsers enforce both.
  {
    key: 'Content-Security-Policy',
    value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'",
  },
]

// The site's own header rules (src/site/headers.mjs), after the kit's: checked, never the kit's
// security baseline on every page.
const siteHeaders = await readSiteHeaders(new URL('./src/site/headers.mjs', import.meta.url))
// The site's own permanent redirects (site.config.json `redirects`), checked: 308, never elsewhere.
const siteConfig = JSON.parse(readFileSync(new URL('./site.config.json', import.meta.url), 'utf8'))
const redirects = siteRedirects(siteConfig.redirects)
// The largest body Next.js buffers before the proxy: 1 MB, or the largest a site names for its
// paths (requests.bodyLimits); the proxy refuses anything over a path's own limit.
const proxyBodyBytes = largestBodyLimit(checkedBodyLimits(siteConfig.requests?.bodyLimits))

const config = withPayload({
  // No "X-Powered-By: Next.js, Payload" (withPayload adds it unless this is false).
  poweredByHeader: false,
  async redirects() {
    return redirects
  },
  // next dev never prints the one-time links (sign-in, set-password): their path holds the token.
  logging: { incomingRequests: { ignore: [/\/api\/auth\//, /\/admin\/reset\//] } },
  experimental: {
    globalNotFound: true,
    // src/proxy.ts sees every path but a form with files (a stage's access code,
    // src/core/http/stage-access.ts): Next.js buffers each body it sees, before the route, and
    // passes a cut body on without an error. 1 MB, PROXY_BODY_BYTES of src/core/http/proxy.ts,
    // which refuses a longer one with 413; a form with files skips the proxy and is read by its
    // route within its own limit (a security audit, 8 December 2026: 64 MB per request, on any path).
    proxyClientMaxBodySize: proxyBodyBytes,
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
      ...siteHeaders,
    ]
  },
})

// Payload adds Critical-CH to every response: Chromium then replays a new browser's first
// navigation to /api/auth, and a sign-in link is used twice (seen by a site of the kit, 25 December
// 2026). An API call renders no theme: none there; the pages and the administration keep theirs.
const payloadHeaders = config.headers
config.headers = async () => [
  ...((await payloadHeaders?.()) ?? []),
  { source: '/api/:path*', headers: [{ key: 'Critical-CH', value: '' }] },
]

// The build's source maps to Sentry, when the site names its project and the CI gives the token
// (src/core/errors/source-maps.mjs); otherwise the configuration as it is.
const upload = sourceMapUpload(siteConfig, process.env)
export default upload
  ? (await import('@sentry/nextjs/config')).withSentryConfig(config, upload)
  : config
