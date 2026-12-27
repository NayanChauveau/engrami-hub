import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// The media endpoints in site.config.json (requests), as deploy/site_config.py turns them into
// Traefik rules: a stream route's public path takes `Path(p) || PathPrefix(p/)` (`_path_rule`).

interface StreamRoute {
  path: string
  maxBytes: number
  public?: string
}
const requests = (
  JSON.parse(readFileSync('site.config.json', 'utf8')) as {
    requests: { streamRoutes: StreamRoute[]; bodyLimits: { path: string; maxBytes: number }[] }
  }
).requests

/** deploy/site_config.py's `_path_rule`, as a predicate on a request path. */
const pathRule = (rule: string) => (path: string) =>
  rule.endsWith('/') ? path.startsWith(rule) : path === rule || path.startsWith(`${rule}/`)

void test('the media chunk route is a stream route of 100 MB, public at /api/publish-media', () => {
  assert.deepEqual(
    requests.streamRoutes.find((route) => route.path === '/api/envois/publish-media'),
    { path: '/api/envois/publish-media', maxBytes: 104_857_600, public: '/api/publish-media' },
  )
  // The editions' route stays as it was.
  assert.deepEqual(
    requests.streamRoutes.find((route) => route.path === '/api/envois/publish'),
    { path: '/api/envois/publish', maxBytes: 104_857_600, public: '/api/publish' },
  )
})

void test('the "missing" query has an 8 MiB body limit', () => {
  assert.deepEqual(requests.bodyLimits, [{ path: '/api/publish-missing', maxBytes: 8_388_608 }])
})

void test('Traefik routes /api/publish-missing to no stream route', () => {
  const rules = requests.streamRoutes.flatMap((route) => [
    route.path,
    ...(route.public ? [route.public] : []),
  ])
  for (const path of ['/api/publish-missing', '/api/publish-missing/x'])
    for (const rule of rules) assert.equal(pathRule(rule)(path), false, `${rule} takes ${path}`)
  // The rule does take what it should: the chunks, and editions (even one named "media").
  assert.ok(pathRule('/api/publish-media')('/api/publish-media'))
  assert.ok(pathRule('/api/publish')('/api/publish/media'))
  assert.ok(!pathRule('/api/publish')('/api/publish-media'))
})
