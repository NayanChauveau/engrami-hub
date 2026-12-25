// The private pages' secrets never reach the logs (audit of a site made from the starter, 23 December 2026, B12): one
// list, the audience measurement's (analytics.privatePaths and the order pages), for both.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { redactPrivatePath } from '../src/core/http/analytics'
import { reportRequestError } from '../src/core/http/request-error'
import { summarizeCspReports } from '../src/core/http/csp'
import { site } from '../src/core/site'

/** A site with private pages of its own: payment links, certificates to receive, offers. */
const config = {
  identity: { locales: ['fr', 'en'] },
  modules: {
    orders: {
      trackingPath: '/{locale}/commande/suivi/{reference}',
      accessPath: '/{locale}/commande/acces',
    },
  },
  analytics: {
    privatePaths: [
      '/p',
      '/{locale}/p',
      '/{locale}/recevoir/*',
      '/{locale}/offre/*',
      '/{locale}/offres/arret',
    ],
  },
}

void test('B12: every segment past the fixed start of a private page is redacted; any other path stays', () => {
  const cases: [string, string][] = [
    ['/p/Zk3uQ9-secret', '/p/REDACTED'],
    ['/fr/p/Zk3uQ9-secret', '/fr/p/REDACTED'],
    ['/en/recevoir/c2VjcmV0', '/en/recevoir/REDACTED'],
    ['/fr/offre/qr/c2VjcmV0', '/fr/offre/REDACTED/REDACTED'],
    ['/fr/offres/arret/c2VjcmV0', '/fr/offres/arret/REDACTED'],
    ['/fr/commande/suivi/EX-2026-ABC/merci', '/fr/commande/suivi/REDACTED/REDACTED'],
    ['/fr/commande/acces', '/fr/commande/acces'],
    // A page whose name only starts like a private one, and the public pages, unchanged.
    ['/fr/paintings', '/fr/paintings'],
    ['/fr/offres', '/fr/offres'],
    ['/fr/artistes/lea-moreau', '/fr/artistes/lea-moreau'],
  ]
  for (const [path, kept] of cases) assert.equal(redactPrivatePath(path, config), kept, path)
})

// The site's own private pages: its order tracking page, when the orders module is installed.
// Without it (« aucun » module), the site has no private page, and nothing is to be masked.
const orders = site.modules.orders

void test(
  'B12: the error logs and the CSP reports keep no private page’s secret',
  { skip: orders ? false : 'sans le module des commandes, aucune page privée sur ce site' },
  () => {
    const lines: string[] = []
    const log = {
      error: (entry: { path: string }) => lines.push(JSON.stringify(entry)),
    } as unknown as Parameters<typeof reportRequestError>[0]
    const tracking = (orders?.trackingPath ?? '')
      .replace('{locale}', site.identity.locales[0] ?? 'fr')
      .replace('{reference}', 'EX-2026-SECRET')
    reportRequestError(
      log,
      new Error('boom'),
      { path: `${tracking}?t=1`, method: 'GET', headers: {} },
      {
        routerKind: 'App Router',
        routePath: '/[locale]/commande/suivi/[reference]',
        routeType: 'render',
      },
    )
    assert.doesNotMatch(lines.join(''), /EX-2026-SECRET/)
    const report = JSON.stringify({
      'csp-report': {
        'document-uri': `https://shop.example.test${tracking}/merci`,
        'violated-directive': 'script-src',
        'blocked-uri': 'inline',
      },
    })
    assert.doesNotMatch(JSON.stringify(summarizeCspReports(report)), /EX-2026-SECRET/)
  },
)
