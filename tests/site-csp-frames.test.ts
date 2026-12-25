// Engrami hub: the deck pages frame their card previews, the hub's own sandboxed documents; every
// other page keeps frames closed, the administration too (csp.framePages of site.config.json).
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

void test('deck pages frame the hub only, other pages and the administration nothing', () => {
  for (const path of ['/fr/d/lea/deck-1', '/en/d/lea/deck-1'])
    assert.equal(frameSrc(path), "frame-src 'self'", path)
  for (const path of ['/fr', '/fr/decks', '/en/decks', '/fr/guide', '/fr/compte', '/fr/dx'])
    assert.equal(frameSrc(path), "frame-src 'none'", path)
  assert.equal(frameSrc('/admin', true), "frame-src 'none'")
})
