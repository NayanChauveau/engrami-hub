// The routes under /api/envois/ skip the proxy, whatever their body (src/proxy.ts): each is
// declared (site.config.json requests.streamRoutes) and wraps its handlers with uploadRoute
// (src/core/http/upload-route.ts), which checks the access code and counts the body as it is read.
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { test } from 'node:test'
import { NextRequest, NextResponse } from 'next/server'
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server'
import { config as proxyConfig } from '../src/proxy'
import { site } from '../src/core/site'
import {
  drainBound,
  streamRouteFor,
  uploadRoute,
  type StreamRoute,
} from '../src/core/http/upload-route'
import { PROBE_ROUTE } from '../src/core/http/upload-probe'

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

/** A module path as a route file writes it (`@/…` or relative), to its file, or null. */
function resolveImport(from: string, specifier: string): string | null {
  const base = specifier.startsWith('@/')
    ? join(process.cwd(), 'src', specifier.slice(2))
    : specifier.startsWith('.')
      ? resolve(dirname(from), specifier)
      : null
  if (!base) return null
  for (const file of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')])
    if (/\.tsx?$/.test(file) && existsSync(file)) return file
  return null
}

/**
 * The sources that make a route: its file, and what it re-exports (tests/architecture.test.ts
 * keeps a route file to a re-export of its module: `export { POST } from '@/modules/…'`), followed
 * a few steps, so that the module's file is the one checked.
 */
function routeSources(file: string, depth = 3): string[] {
  const source = readFileSync(file, 'utf8')
  if (depth === 0) return [source]
  const reexports = [...source.matchAll(/export\s+(?:\*|\{[^}]*\})\s+from\s+['"]([^'"]+)['"]/g)]
    .map(([, specifier]) => resolveImport(file, specifier ?? ''))
    .filter((target): target is string => target !== null)
  return [source, ...reexports.flatMap((target) => routeSources(target, depth - 1))]
}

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
      source: routeSources(file).join('\n'),
    }))
    .filter(({ address }) => address === '/api/envois' || address.startsWith('/api/envois/'))
}

void test('every route of /api/envois/ is declared and wraps its handlers with uploadRoute', () => {
  // The site's, and the kit's own probe (404 outside the kit's tests).
  const declared = [...(site.requests?.streamRoutes ?? []), PROBE_ROUTE]
  for (const { address, source } of uploadRouteFiles()) {
    // A dynamic segment ([id]) is covered by its declared prefix.
    const prefix = address.split('/[')[0] ?? address
    assert.ok(streamRouteFor(prefix, declared), `${address} : déclarée dans requests.streamRoutes`)
    // In the route file, or in the module's file it re-exports.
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

void test('a route file that re-exports its module is checked in the module’s file', () => {
  const root = mkdtempSync(join(tmpdir(), 'upload-routes-'))
  mkdirSync(join(root, 'route'), { recursive: true })
  mkdirSync(join(root, 'module', 'http'), { recursive: true })
  writeFileSync(
    join(root, 'route', 'route.ts'),
    "export { POST } from '../module/http/publish-route'\n",
  )
  writeFileSync(
    join(root, 'module', 'http', 'publish-route.ts'),
    'export const POST = uploadRoute(publish)\n',
  )
  writeFileSync(join(root, 'route', 'bare.ts'), "export * from '../module/http/plain'\n")
  writeFileSync(join(root, 'module', 'http', 'plain.ts'), 'export const POST = publish\n')
  assert.match(routeSources(join(root, 'route', 'route.ts')).join('\n'), /\buploadRoute\(/)
  assert.doesNotMatch(routeSources(join(root, 'route', 'bare.ts')).join('\n'), /\buploadRoute\(/)
})

void test('a request that is not this runtime’s Request (next start) is rebuilt from its parts', async () => {
  const handler = uploadRoute(
    async (request: Request) =>
      new Response(`${request.method} ${request.headers.get('x-edition')} ${await request.text()}`),
    { routes, gate: open },
  )
  const foreign = (body: string) => {
    const values = new Map([
      ['x-edition', 'fr'],
      ['content-type', 'application/gzip'],
    ])
    return {
      url: 'https://site.test/api/envois/publish/fr',
      method: 'POST',
      headers: {
        get: (name: string) => values.get(name.toLowerCase()) ?? null,
        forEach: (fn: (value: string, name: string) => void) => {
          values.forEach(fn)
        },
      },
      body: new Response(body).body,
    }
  }
  const fine = await handler(foreign('abc'), undefined)
  assert.equal(fine.status, 200)
  assert.equal(await fine.text(), 'POST fr abc')
  assert.equal((await handler(foreign('x'.repeat(11)), undefined)).status, 413)
})

/** A body of `chunks` chunks of `size` bytes, and how many of them the server pulled. */
function countedSource(chunks: number, size: number) {
  let pulled = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled === chunks) {
        controller.close()
        return
      }
      pulled++
      controller.enqueue(new Uint8Array(size))
    },
  })
  return { body, pulled: () => pulled }
}

void test('a refused body is read and thrown away up to its bound, so that its 413 is read', async () => {
  // The bound: twice the limit, never more than 16 MB past it.
  assert.equal(drainBound(10), 20)
  assert.equal(drainBound(100 * 1024 * 1024), 116 * 1024 * 1024)
  // Declared over the limit, within the bound: read to the end, then 413.
  const within = countedSource(15, 1)
  const declared = await echo(
    post('/api/envois/publish', within.body, { 'content-length': '15' }),
    undefined,
  )
  assert.equal(declared.status, 413)
  assert.equal(within.pulled(), 15, 'tout le corps lu avant la réponse')
  // Declared past the bound: answered at once, nothing read.
  const far = countedSource(30, 1)
  assert.equal(
    (await echo(post('/api/envois/publish', far.body, { 'content-length': '30' }), undefined))
      .status,
    413,
  )
  assert.ok(far.pulled() <= 1, 'rien lu au-delà de la borne')
  // No length said, run over while read: the rest is read up to the bound, then 413.
  const streamed = countedSource(15, 1)
  assert.equal((await echo(post('/api/envois/publish', streamed.body), undefined)).status, 413)
  assert.equal(streamed.pulled(), 15)
  const endless = countedSource(1000, 1)
  assert.equal((await echo(post('/api/envois/publish', endless.body), undefined)).status, 413)
  assert.ok(
    endless.pulled() <= drainBound(10) + 2,
    `arrêté à la borne : ${String(endless.pulled())}`,
  )
})
