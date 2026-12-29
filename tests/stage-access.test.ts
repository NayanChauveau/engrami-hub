// The access code of a preproduction stage (src/core/http/stage-access.ts, stageGate of the proxy).
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { test } from 'node:test'
import { NextRequest } from 'next/server'
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server'
import nextConfig from '../next.config.mjs'
import { PROXY_BODY_BYTES, pageOrAction, siteProxy, stageGate } from '../src/core/http/proxy'
import { largestBodyLimit } from '../src/core/http/body-limits.mjs'
import { site as siteConfig } from '../src/core/site'
import { config as proxyConfig } from '../src/proxy'
import { stageAccessMessage } from '../src/core/slots/StageAccessPage'
import { stageAccessState } from '../src/core/http/stage-access-page'
import {
  ACCESS_COOKIE,
  EVERYONE,
  PER_ADDRESS,
  WrongCodes,
  accessCookie,
  retryAt,
  retryTime,
  safeNext,
  stageAccess,
  validCookie,
  type StageAccess,
} from '../src/core/http/stage-access'

const site = 'https://preprod.shop.example'
const access: StageAccess = { stage: 'preprod', code: '48213705', secret: 's'.repeat(40) }
const now = Date.UTC(2026, 11, 6, 12)
let addresses = 0

const ask = (
  path: string,
  init: { headers?: Record<string, string>; method?: string; body?: BodyInit } = {},
) =>
  new NextRequest(`${site}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      accept: 'text/html',
      'x-real-ip': `10.0.0.${String((addresses += 1))}`,
      ...init.headers,
    },
    ...(init.body ? { body: init.body } : {}),
  })

void test('production, and any server that is no preproduction stage, has no gate', async () => {
  assert.equal(stageAccess({}), null)
  assert.equal(
    stageAccess({
      DEPLOY_STAGE: 'production',
      DATABASE_URL: 'postgresql://x:y@postgres/shop',
      APP_URL: 'https://shop.example',
      STAGE_ACCESS_CODE: '48213705',
    }),
    null,
  )
  assert.equal(await stageGate(ask('/fr'), null, now), null)
  const stage = stageAccess({
    DEPLOY_STAGE: 'preprod',
    DATABASE_URL: 'postgresql://x:y@postgres/shop_preprod',
    APP_URL: site,
    STAGE_ACCESS_CODE: '48213705',
    PAYLOAD_SECRET: 'secret',
  })
  assert.deepEqual(stage, { stage: 'preprod', code: '48213705', secret: 'secret' })
})

void test('without the code: the access page, health and assets only; pages go there, the rest is 404', async () => {
  for (const path of ['/fr/acces', '/en/acces', '/api/health', '/api/ready', '/_next/static/x.js'])
    assert.equal(await stageGate(ask(path), access, now), null, path)
  const page = await stageGate(ask('/fr/artistes/lise?x=1'), access, now)
  assert.ok(page)
  assert.equal(page.status, 303)
  assert.equal(
    page.headers.get('location'),
    `${site}/fr/acces?suite=%2Ffr%2Fartistes%2Flise%3Fx%3D1`,
  )
  const english = await stageGate(ask('/en/artists'), access, now)
  assert.ok(english)
  assert.match(english.headers.get('location') ?? '', /\/en\/acces/)
  for (const path of [
    '/api/artworks',
    '/api/media/file/a.jpg',
    '/_next/image?url=x',
    '/robots.txt',
  ])
    assert.equal(
      (await stageGate(ask(path, { headers: { accept: '*/*' } }), access, now))?.status,
      404,
      path,
    )
  assert.equal((await stageGate(ask('/api/artworks'), access, now))?.status, 404)
})

void test('a site may open a few public prefixes under /api/, none by default', async () => {
  const { openWithoutCode } = await import('../src/core/http/stage-access')
  assert.equal(openWithoutCode('/api/polices/inter.woff2'), false)
  assert.equal(openWithoutCode('/api/polices/inter.woff2', ['/api/polices/']), true)
  assert.equal(openWithoutCode('/api/polices', ['/api/polices/']), false)
  assert.equal(openWithoutCode('/api/artworks', ['/api/polices/']), false)
  const { parseSite } = await import('../src/core/site')
  const raw = JSON.parse(readFileSync('site.config.json', 'utf8')) as Record<string, unknown>
  for (const openPaths of [['/fr/compte/'], ['/api/polices'], ['/api/../admin/']])
    assert.throws(() => parseSite({ ...raw, stageAccess: { openPaths } }), String(openPaths))
  assert.doesNotThrow(() => parseSite({ ...raw, stageAccess: { openPaths: ['/api/polices/'] } }))
})

void test('the right code typed: a signed cookie for 30 days, then the page asked', async () => {
  const body = new URLSearchParams({ code: '48213705', suite: '/fr/expositions' })
  const response = await stageGate(
    ask('/api/acces', {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    }),
    access,
    now,
  )
  assert.ok(response)
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), `${site}/fr/expositions`)
  const cookie = response.cookies.get(ACCESS_COOKIE)
  assert.ok(cookie)
  assert.equal(cookie.httpOnly, true)
  assert.equal(cookie.secure, true)
  assert.equal(cookie.maxAge, 30 * 86400)
  assert.equal(validCookie(access, cookie.value, now), true)
  // With it, everything opens.
  const signedIn = ask('/api/artworks', {
    headers: { cookie: `${ACCESS_COOKIE}=${cookie.value}` },
  })
  assert.equal(await stageGate(signedIn, access, now), null)
})

void test('the cookie: voided by a new code, a new secret, its end or a forged signature', () => {
  const { value } = accessCookie(access, now)
  assert.equal(validCookie(access, value, now + 29 * 86400_000), true)
  assert.equal(validCookie(access, value, now + 31 * 86400_000), false)
  assert.equal(validCookie({ ...access, code: '11112222' }, value, now), false)
  assert.equal(validCookie({ ...access, secret: 't'.repeat(40) }, value, now), false)
  assert.equal(validCookie(access, `${value.split('.')[0] ?? ''}.forged`, now), false)
  assert.equal(validCookie(access, 'garbage', now), false)
  // A stage whose deploy set no code: closed, never open.
  assert.equal(validCookie({ ...access, code: '' }, value, now), false)
})

void test('a link with the code opens, and the code leaves the address', async () => {
  const response = await stageGate(ask('/fr/artistes?code=48213705&ref=qr'), access, now)
  assert.ok(response)
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), `${site}/fr/artistes?ref=qr`)
  assert.ok(response.cookies.get(ACCESS_COOKIE))
  const wrong = await stageGate(ask('/?code=0000'), access, now)
  assert.ok(wrong)
  assert.equal(wrong.headers.get('location'), `${site}/fr/acces?erreur=code`)
})

void test("the stage's app: the code in a header of every request and image", async () => {
  const app = (code: string) =>
    ask('/api/media/file/a.jpg', { headers: { 'x-stage-access': code, accept: '*/*' } })
  assert.equal(await stageGate(app('48213705'), access, now), null)
  assert.equal((await stageGate(app('4822'), access, now))?.status, 404)
})

void test('5 wrong codes per address and per 15 minutes, then wait, even with the right one', async () => {
  const post = (code: string, at = now) =>
    stageGate(
      new NextRequest(`${site}/api/acces`, {
        method: 'POST',
        headers: { 'x-real-ip': '192.0.2.7', 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code }),
      }),
      access,
      at,
    )
  for (let attempt = 0; attempt < PER_ADDRESS.attempts; attempt += 1)
    assert.match((await post('0000'))?.headers.get('location') ?? '', /erreur=code/)
  assert.match((await post('48213705'))?.headers.get('location') ?? '', /erreur=attente/)
  // A quarter of an hour later, the right code opens.
  const later = await post('48213705', now + PER_ADDRESS.windowMs)
  assert.ok(later?.cookies.get(ACCESS_COOKIE))
})

void test('200 wrong codes an hour for everyone, then nobody until the next hour', () => {
  const codes = new WrongCodes()
  for (let attempt = 0; attempt < EVERYONE.attempts; attempt += 1)
    codes.wrong(`10.1.${String(attempt)}.1`, now)
  assert.equal(codes.blocked('203.0.113.9', now), 'everyone')
  assert.equal(codes.blocked('203.0.113.9', now + EVERYONE.windowMs), null)
})

void test("the right code still opens when everyone is over the hour's wrong codes", () => {
  const codes = new WrongCodes()
  for (let attempt = 0; attempt < EVERYONE.attempts; attempt += 1)
    codes.wrong(`10.2.${String(attempt)}.1`, now)
  // A stranger is refused, the code holder gets in (audit of 8 December 2026, B1).
  assert.equal(codes.check('203.0.113.9', '0000', access, now).refused, 'everyone')
  assert.equal(codes.check('203.0.113.9', '48213705', access, now).refused, null)
  // The wait of an address holds even for the right code: else waiting would not stop guessing.
  for (let attempt = 0; attempt < PER_ADDRESS.attempts; attempt += 1)
    codes.check('198.51.100.4', '0000', access, now + EVERYONE.windowMs)
  assert.equal(
    codes.check('198.51.100.4', '48213705', access, now + EVERYONE.windowMs).refused,
    'address',
  )
})

void test("over the hour's wrong codes, an address still gets its few tries and no more", () => {
  const codes = new WrongCodes()
  for (let attempt = 0; attempt < EVERYONE.attempts; attempt += 1)
    codes.wrong(`10.3.${String(attempt)}.1`, now)
  // Not counted, they let a new address try every code: the right one still opens (audit of
  // 10 December 2026, M1).
  for (const [from, address] of [
    ['typed', '203.0.113.9'],
    ['app', '203.0.113.10'],
  ] as const) {
    for (let attempt = 0; attempt < PER_ADDRESS.attempts; attempt += 1)
      assert.equal(
        codes.check(address, `000${String(attempt)}`, access, now, from).refused,
        'everyone',
      )
    assert.equal(codes.check(address, '48213705', access, now, from).refused, 'address')
  }
})

void test('the access page tells the time to try again, Paris time', async () => {
  // 15 December 2026, 17:27:20 UTC = 18:27:20 in Paris; the wait ends 15 minutes after the first.
  const at = Date.UTC(2026, 11, 15, 17, 27, 20)
  const post = (code: string) =>
    stageGate(
      new NextRequest(`${site}/api/acces`, {
        method: 'POST',
        headers: { 'x-real-ip': '192.0.2.42', 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code }),
      }),
      access,
      at,
    )
  for (let attempt = 0; attempt < PER_ADDRESS.attempts; attempt += 1) await post('0000')
  const location = new URL((await post('0000'))?.headers.get('location') ?? '')
  assert.equal(location.searchParams.get('erreur'), 'attente')
  const until = Number(location.searchParams.get('reessai'))
  assert.equal(until, at + PER_ADDRESS.windowMs)
  // Rounded up to the minute, so that the time shown always works.
  assert.equal(retryTime('fr', until), '18 h 43')
  assert.equal(retryTime('en', until), '6:43 PM')
  assert.equal(retryTime('fr', Date.UTC(2026, 6, 1, 7, 5)), '9 h 05')
  // The page shows it while it is still to come, never a time from a forged address.
  assert.equal(retryAt(String(until), at), until)
  for (const value of [String(at - 1000), String(at + 3 * 3600_000), 'x', undefined])
    assert.equal(retryAt(value, at), null, String(value))
  const fr = {
    code_error: 'c',
    attente: 'a',
    ferme: 'f',
    retry: (time: string) => `Réessayez à ${time}.`,
  }
  assert.equal(stageAccessMessage(fr, 'attente', '18 h 43'), 'Réessayez à 18 h 43.')
  assert.equal(stageAccessMessage(fr, 'attente', null), 'a')
  assert.equal(stageAccessMessage(fr, 'code', '18 h 43'), 'c')
})

void test("a wrong code from the app's header takes one try of the browser of the same address, never more", async () => {
  const home = { 'x-real-ip': '192.0.2.77' }
  const app = (code: string) =>
    new NextRequest(`${site}/api/artworks`, {
      headers: { ...home, accept: '*/*', 'x-stage-access': code },
    })
  // The app of 8 December 2026: a wrong code in every call, dozens in a few seconds.
  for (let call = 0; call < 40; call += 1) await stageGate(app('7777'), access, now)
  const typed = await stageGate(
    new NextRequest(`${site}/api/acces`, {
      method: 'POST',
      headers: { ...home, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code: '48213705', suite: '/fr' }),
    }),
    access,
    now,
  )
  assert.ok(typed?.cookies.get(ACCESS_COOKIE))
})

void test("one count per address: typed codes and the app's different codes add up", () => {
  // Audit of 10 December 2026, B1: two counts gave an address 10 tries a quarter of an hour.
  const codes = new WrongCodes()
  const address = '192.0.2.90'
  for (let guess = 0; guess < 3; guess += 1)
    assert.equal(codes.check(address, String(10000000 + guess), access, now, 'app').refused, 'code')
  for (let guess = 0; guess < PER_ADDRESS.attempts - 3; guess += 1)
    assert.equal(codes.check(address, String(20000000 + guess), access, now).refused, 'code')
  assert.equal(codes.check(address, '48213705', access, now).refused, 'address')
  assert.equal(codes.check(address, '48213705', access, now, 'app').refused, 'address')
  assert.equal(codes.blocked(address, now), 'address')
})

void test('the code has 8 digits: another length closes the stage', () => {
  const stage = (code: string) =>
    stageAccess({
      DEPLOY_STAGE: 'preprod',
      DATABASE_URL: 'postgresql://x:y@postgres/shop_preprod',
      APP_URL: site,
      STAGE_ACCESS_CODE: code,
      PAYLOAD_SECRET: 'secret',
    })?.code
  assert.equal(stage('48213705'), '48213705')
  for (const code of ['4821', '1234567', '123456789', '4821370a', ''])
    assert.equal(stage(code), '', code)
})

void test("the app's header: the same wrong code counts once, different ones are limited like typed ones", async () => {
  const app = (code: string, ip: string) =>
    stageGate(
      new NextRequest(`${site}/api/artworks`, {
        headers: { 'x-real-ip': ip, accept: '*/*', 'x-stage-access': code },
      }),
      access,
      now,
    )
  for (let call = 0; call < 40; call += 1) await app('7777', '192.0.2.88')
  assert.equal(await app('48213705', '192.0.2.88'), null)
  // Guessing through the header: after 5 different wrong codes, even the right one waits.
  for (let guess = 0; guess < PER_ADDRESS.attempts; guess += 1)
    await app(String(1000 + guess), '192.0.2.89')
  assert.equal((await app('48213705', '192.0.2.89'))?.status, 404)
})

void test('a refused app header says so in the 404, without the code', async () => {
  const response = await stageGate(
    ask('/api/artworks', { headers: { accept: '*/*', 'x-stage-access': '9999' } }),
    access,
    now,
  )
  assert.ok(response)
  assert.equal(response.status, 404)
  assert.equal(response.headers.get('x-stage-access'), 'refused')
  // Without the header, nothing tells the gate apart from a missing page.
  const plain = await stageGate(ask('/api/artworks', { headers: { accept: '*/*' } }), access, now)
  assert.ok(plain)
  assert.equal(plain.headers.get('x-stage-access'), null)
})

void test('back only to a page of the site, never another site', () => {
  assert.equal(safeNext('/fr/artistes'), '/fr/artistes')
  for (const value of ['//evil.example', 'https://evil.example', '/\\evil', '', null])
    assert.equal(safeNext(value), '/', String(value))
})

void test('the proxy still dresses only the pages and actions it did before', () => {
  const headers = new Headers()
  for (const path of ['/fr', '/fr/x', '/en/y', '/admin', '/admin/z'])
    assert.equal(pageOrAction(path, headers), true, path)
  for (const path of ['/', '/api/health', '/_next/static/a.js', '/france', '/administration'])
    assert.equal(pageOrAction(path, headers), false, path)
  assert.equal(pageOrAction('/api/x', new Headers({ 'next-action': 'abc' })), true)
})

void test('the proxy reads 1 MB at most, and refuses a longer body instead of cutting it', async () => {
  // Next.js buffers the body of every request the proxy sees, before the route, and hands a cut body
  // on without an error: 1 MB, refused with 413 past it (a security audit, 8 December 2026). A site
  // that names paths with a larger limit (requests.bodyLimits) lets Next.js buffer up to the largest,
  // in bytes; the proxy keeps 1 MB everywhere else.
  const experimental = (nextConfig as { experimental?: { proxyClientMaxBodySize?: number } })
    .experimental
  assert.equal(
    experimental?.proxyClientMaxBodySize,
    largestBodyLimit(siteConfig.requests?.bodyLimits),
  )
  assert.equal(PROXY_BODY_BYTES, 1024 * 1024)
  const post = (length: number) =>
    siteProxy(
      new NextRequest('https://site.test/api/x', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': String(length) },
      }),
    )
  assert.equal((await post(PROXY_BODY_BYTES + 1)).status, 413)
  assert.notEqual((await post(PROXY_BODY_BYTES)).status, 413)
})

void test('a form with files skips the proxy only under /api/envois/: its routes read it within their limit, and check the access code', () => {
  const multipart = proxyConfig.matcher
    .flatMap((entry) => (typeof entry === 'object' ? [entry] : []))
    .filter((entry) =>
      [...(entry.has ?? []), ...(entry.missing ?? [])].some((rule) => rule.key === 'content-type'),
    )
  // Two entries: every path without files, and every path with files but the routes that receive
  // them, under /api/envois/ (the starter's convention, STARTER.md); never a path taken whole.
  assert.equal(multipart.length, 2)
  assert.ok(!proxyConfig.matcher.includes('/:path*'), 'no entry takes a form with files whole')
  const rule = multipart.flatMap((entry) => ('missing' in entry ? entry.missing : [])).at(0)
  assert.ok(rule)
  const pattern = new RegExp(`^${rule.value}$`)
  assert.ok(pattern.test('multipart/form-data; boundary=----x'))
  assert.ok(!pattern.test('application/json'))
  assert.ok(!pattern.test('application/x-www-form-urlencoded'))
})

// Security audit of a site made from the starter, 23 December 2026: a request that called
// itself « multipart » reached every API route of a preproduction stage without its access code.
void test('preproduction: a form with files to a route outside /api/envois/ meets the access code: 404', async () => {
  const files = { 'content-type': 'multipart/form-data; boundary=x' }
  for (const path of ['/api/demo/connexion', '/api/users/login', '/api/a-route/x', '/'])
    assert.equal(
      unstable_doesMiddlewareMatch({ config: proxyConfig, url: path, headers: files }),
      true,
      `${path} goes through the proxy, with files or without`,
    )
  for (const method of ['GET', 'POST']) {
    const gate = await stageGate(
      ask('/api/demo/connexion', { method, headers: { ...files, accept: '*/*' } }),
      access,
      now,
    )
    assert.equal(gate?.status, 404, method)
  }
  // The starter's own routes that receive files, the administration's uploads, skip it, and
  // nothing next to them does.
  for (const path of [
    '/api/envois',
    '/api/envois/oeuvres',
    '/api/envois/oeuvres/12',
    '/api/media',
    '/api/media/12',
    '/api/customer-photos',
  ])
    assert.equal(
      unstable_doesMiddlewareMatch({ config: proxyConfig, url: path, headers: files }),
      false,
      path,
    )
  for (const path of [
    '/api/mediatheque',
    '/api/media-x',
    '/fr/api/media',
    '/api/envoisx',
    '/api/x/envois',
  ])
    assert.equal(
      unstable_doesMiddlewareMatch({ config: proxyConfig, url: path, headers: files }),
      true,
      path,
    )
})

/** The route files of the site, by their address (route groups and the file name left out). */
function routeFiles(): { path: string; source: string }[] {
  const root = join(process.cwd(), 'src', 'app')
  const found: { path: string; source: string }[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name)
      if (entry.isDirectory()) walk(file)
      else if (entry.name === 'route.ts')
        found.push({
          path: `/${relative(root, dir)
            .split(sep)
            .filter((segment) => !/^\(.*\)$/.test(segment))
            .join('/')}`,
          source: readFileSync(file, 'utf8'),
        })
    }
  }
  walk(root)
  return found
}

void test('a route that reads a form with files lives under /api/envois/, where the proxy lets it through', () => {
  const readsFiles = /\.formData\(|multipart\/form-data|busboy/
  const outside = routeFiles()
    .filter(({ source }) => readsFiles.test(source))
    .map(({ path }) => path)
    .filter((path) => !/^\/api\/envois(?:\/|$)/.test(path))
  assert.deepEqual(outside, [])
})

void test('the access page’s props come from the address: error, page to go back to, time to try again', () => {
  const soon = String(Date.now() + 10 * 60 * 1000)
  const wait = stageAccessState('fr', { erreur: 'attente', suite: '/fr/compte', reessai: soon })
  assert.equal(wait.error, 'attente')
  assert.equal(wait.next, '/fr/compte')
  assert.equal(wait.action, '/api/acces')
  assert.match(wait.retry ?? '', /\d/)
  // An unknown error, a page off the site, a wrong code without a wait.
  const off = stageAccessState('fr', { erreur: 'nope', suite: '//evil.test', reessai: soon })
  assert.deepEqual([off.error, off.next, off.retry], [null, '/', null])
  assert.equal(stageAccessState('en', { erreur: 'code', reessai: soon }).retry, null)
})
