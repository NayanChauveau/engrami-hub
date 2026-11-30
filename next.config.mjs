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
const baselinePolicy = {
  key: 'Content-Security-Policy',
  value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'",
}

const config = withPayload({
  // No "X-Powered-By: Next.js, Payload" (withPayload adds it unless this is false).
  poweredByHeader: false,
  // Sign-in and password-reset URLs contain one-use credentials. Never log them in development.
  logging: { incomingRequests: { ignore: [/\/api\/auth\//, /\/admin\/reset\//] } },
  experimental: { globalNotFound: true },
  // The Docker build sets NEXT_OUTPUT=standalone: the web image then ships only the traced server
  // files (no build tooling). Local and test builds keep the regular `.next` output for `next start`.
  // The server runs the compiled chunks: TypeScript sources and project files picked up by the
  // trace are left out (withPayload adds its own drizzle-kit exclusion to the same list).
  ...(process.env.NEXT_OUTPUT === 'standalone'
    ? {
        output: 'standalone',
        outputFileTracingExcludes: {
          '**/*': [
            'src/**/*',
            'tests/**/*',
            'pnpm-lock.yaml',
            'pnpm-workspace.yaml',
            'tsconfig.json',
            'postcss.config.mjs',
          ],
        },
      }
    : {}),
  typescript: { tsconfigPath: process.env.NEXT_TSCONFIG_PATH || 'tsconfig.json' },
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // The hub sells nothing: its terms are terms of use (spec 2026-11-30-revue-ux-ouverture, point 2).
  async redirects() {
    return [
      {
        source: '/fr/conditions-generales-de-vente',
        destination: '/fr/conditions-d-utilisation',
        permanent: true,
      },
      { source: '/en/terms-of-sale', destination: '/en/terms-of-use', permanent: true },
    ]
  },
  async headers() {
    return [
      { source: '/:path*', headers: security },
      // Engrami hub (decks module): a card preview (/preview/…) sets its own policy, with the hub's
      // origin read at run time (src/modules/decks/adapters/http/preview-route.ts). A header set
      // here would replace the route's, so the baseline policy skips that path.
      { source: '/:path((?!preview/).*)', headers: [baselinePolicy] },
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
      // Engrami hub (decks module): published decks and their media, served to the add-on
      // (src/modules/decks/adapters/http/serve-route.ts). A header set here wins over the route's
      // own, so the media policy is set here: an SVG or HTML file of a deck never runs.
      {
        source: '/d/:path*',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: "default-src 'none'; frame-ancestors 'none'; sandbox",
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

// Payload adds Critical-CH globally. Chromium then replays a first navigation to /api/auth,
// consuming a magic link twice when opened in a new browser. API calls do not render a theme.
const payloadHeaders = config.headers
config.headers = async () => [
  ...(await payloadHeaders()),
  { source: '/api/:path*', headers: [{ key: 'Critical-CH', value: '' }] },
]
export default config
