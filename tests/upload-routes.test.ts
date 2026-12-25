// The routes under /api/envois/ skip the proxy, whatever their body (src/proxy.ts): each is
// declared (site.config.json requests.streamRoutes) and wraps its handlers with uploadRoute
// (src/core/http/upload-route.ts), which checks the access code and counts the body as it is read.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { test } from 'node:test'
import { NextRequest, NextResponse } from 'next/server'
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server'
import { config as proxyConfig } from '../src/proxy'
import { site } from '../src/core/site'
import { streamRouteFor, uploadRoute, type StreamRoute } from '../src/core/http/upload-route'

const routes: StreamRoute[] = [{ path: '/api/envois/publish', maxBytes: 10 }]
const open = () => Promise.resolve(null)
const echo = uploadRoute(async (request: Request) => new Response(await request.text()), {
  routes,
  gate: open,
})
const post = (path: string, body: BodyInit | null, headers: Record<string, string> = {}) =>
  new Request(`https://site.test${path}`, {
    method: 'POST',
    body,
    headers,
    duplex: 'half',
  } as RequestInit)

void test('a route under /api/envois/ answers only if declared: 404 otherwise', async () => {
  assert.equal(streamRouteFor('/api/envois/publish', routes)?.maxBytes, 10)
  assert.equal(streamRouteFor('/api/envois/publish/deck', routes)?.maxBytes, 10)
  assert.equal(streamRouteFor('/api/envois/other', routes), null)
  assert.equal(streamRouteFor('/api/publish', routes), null)
  assert.equal((await echo(post('/api/envois/other', 'x'), undefined)).status, 404)
})

void test('the body is the handler’s, counted as it is read: 413 past the limit, declared or not', async () => {
  const fine = await echo(post('/api/envois/publish', 'abc'), undefined)
  assert.equal(fine.status, 200)
  assert.equal(await fine.text(), 'abc')
  // A declared length over the limit: refused before anything is read.
  assert.equal(
    (await echo(post('/api/envois/publish', 'x'.repeat(5), { 'content-length': '11' }), undefined))
      .status,
    413,
  )
  // No length said (a stream): stopped as it runs over.
  const chunks = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let index = 0; index < 4; index++) controller.enqueue(new TextEncoder().encode('xxxx'))
      controller.close()
    },
  })
  assert.equal((await echo(post('/api/envois/publish', chunks), undefined)).status, 413)
})

void test('a preproduction stage’s access code applies, as the proxy would have', async () => {
  const closed = uploadRoute(() => new Response('never'), {
    routes,
    gate: () => Promise.resolve(new NextResponse(null, { status: 404 })),
  })
  const response = await closed(post('/api/envois/publish', 'x'), undefined)
  assert.equal(response.status, 404)
  assert.equal(await response.text(), '')
  assert.ok(new NextRequest('https://site.test/api/envois/publish'))
})

void test('every request under /api/envois/ skips the proxy, whatever its body; nothing next to it does', () => {
  for (const headers of [
    {},
    { 'content-type': 'application/json' },
    { 'content-type': 'application/gzip' },
    { 'content-type': 'multipart/form-data; boundary=x' },
  ]) {
    for (const url of ['/api/envois', '/api/envois/publish', '/api/envois/oeuvres/12'])
      assert.equal(unstable_doesMiddlewareMatch({ config: proxyConfig, url, headers }), false, url)
    for (const url of ['/api/envoisx', '/api/x/envois', '/api/publish', '/fr/api/envois'])
      assert.equal(unstable_doesMiddlewareMatch({ config: proxyConfig, url, headers }), true, url)
  }
})

/** The route files under /api/envois/, by their address (route groups left out). */
function uploadRouteFiles(): { address: string; source: string }[] {
  const app = join(process.cwd(), 'src', 'app')
  const walk = (dir: string): string[] =>
    existsSync(dir)
      ? readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
          entry.isDirectory()
            ? walk(join(dir, entry.name))
            : entry.name === 'route.ts'
              ? [join(dir, entry.name)]
              : [],
        )
      : []
  return walk(app)
    .map((file) => ({
      address: `/${relative(app, file)
        .split(sep)
        .slice(0, -1)
        .filter((segment) => !/^\(.*\)$/.test(segment))
        .join('/')}`,
      source: readFileSync(file, 'utf8'),
    }))
    .filter(({ address }) => address === '/api/envois' || address.startsWith('/api/envois/'))
}

void test('every route of /api/envois/ is declared and wraps its handlers with uploadRoute', () => {
  const declared = site.requests?.streamRoutes ?? []
  for (const { address, source } of uploadRouteFiles()) {
    // A dynamic segment ([id]) is covered by its declared prefix.
    const prefix = address.split('/[')[0] ?? address
    assert.ok(streamRouteFor(prefix, declared), `${address} : déclarée dans requests.streamRoutes`)
    assert.match(source, /\buploadRoute\(/, `${address} : ses méthodes passent par uploadRoute`)
  }
})

void test('a route with a segment (/api/envois/publish/<edition>) is its declared path’s, with its limit', async () => {
  const publish = uploadRoute(
    async (request: Request, { params }: { params: Promise<{ edition: string }> }) =>
      new Response(`${(await params).edition}:${(await request.text()).length}`),
    { routes, gate: open },
  )
  const context = { params: Promise.resolve({ edition: 'fr' }) }
  assert.equal(streamRouteFor('/api/envois/publish/fr', routes)?.path, '/api/envois/publish')
  assert.equal(streamRouteFor('/api/envois/publisher', routes), null)
  const fine = await publish(post('/api/envois/publish/fr', 'x'.repeat(10)), context)
  assert.equal(await fine.text(), 'fr:10')
  assert.equal((await publish(post('/api/envois/publish/fr', 'x'.repeat(11)), context)).status, 413)
  assert.equal((await publish(post('/api/envois/publisher', 'x'), context)).status, 404)
})
