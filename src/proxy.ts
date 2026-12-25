// Next.js reads `config.matcher` statically: it stays a literal here, the logic lives in the core.
export { siteProxy as proxy, LOCALE_HEADER, PATHNAME_HEADER } from './core/http/proxy'

export const config = {
  matcher: [
    '/fr',
    '/fr/:path*',
    '/en',
    '/en/:path*',
    '/admin',
    '/admin/:path*',
    // Any path with a `Next-Action` header: a forged one is refused before Next.js (core/http/proxy).
    { source: '/:path*', has: [{ type: 'header', key: 'next-action' }] },
    // Every other path too: a preproduction stage's access code stops it first (core/http/proxy,
    // stage-access.ts); anywhere else such a path goes on untouched (pageOrAction). But the routes
    // under /api/envois/, whatever their body: they read it themselves, counted as it arrives, and
    // check the access code in the proxy's place (core/http/upload-route.ts, uploadRoute), each
    // declared in site.config.json (requests.streamRoutes); an undeclared one answers 404.
    {
      source: '/((?!api/envois(?:/|$)).*)',
      missing: [{ type: 'header', key: 'content-type', value: 'multipart/form-data.*' }],
    },
    // A form with files too, anywhere but the routes that receive files: Next.js would buffer
    // their files whole before the route, which reads them itself, within its limit, and applies
    // the access code in the proxy's place (STARTER.md, « Envois de fichiers »). They live under
    // /api/envois/, every site's, and the administration's uploads to the starter's upload
    // collections, which Payload reads itself (media, customer-photos).
    {
      source: '/((?!api/envois(?:/|$)|api/media(?:/|$)|api/customer-photos(?:/|$)).*)',
      has: [{ type: 'header', key: 'content-type', value: 'multipart/form-data.*' }],
    },
  ],
}
