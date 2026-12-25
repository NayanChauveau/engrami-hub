// Engrami hub: the public pages may frame the card previews, the hub's own sandboxed documents
// (sandbox without allow-same-origin, src/site/headers.mjs). Every public page, not only the deck
// pages: a deck page reached by a client-side navigation (from the home page or the catalogue)
// keeps the CSP of the page the visitor came from. Frames load nothing but the hub itself, and the
// administration frames nothing (csp.framePages of site.config.json).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contentSecurityPolicy, framesFor } from '../src/core/http/csp'
import { site } from '../src/core/site'

const frameSrc = (path: string, admin = false) =>
  contentSecurityPolicy({
    nonce: 'n',
    admin,
    dev: false,
    frames: framesFor(path, site.csp?.framePages),
  })
    .split('; ')
    .find((part) => part.startsWith('frame-src'))

void test('public pages frame the hub only, the administration nothing', () => {
  for (const path of [
    '/fr',
    '/en',
    '/fr/d/lea/deck-1',
    '/en/d/lea/deck-1',
    '/fr/decks',
    '/fr/guide',
  ])
    assert.equal(frameSrc(path), "frame-src 'self'", path)
  for (const path of ['/admin', '/admin/collections/decks'])
    assert.equal(frameSrc(path, true), "frame-src 'none'", path)
  // No other origin, ever.
  for (const page of site.csp?.framePages ?? [])
    assert.deepEqual(page.origins, ["'self'"], page.path)
})
