import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { Writable } from 'node:stream'
import { NextRequest } from 'next/server'
import {
  CSP_REPORT_PATH,
  MONACO_CDN,
  PAYLOAD_THEME_SCRIPT,
  contentSecurityPolicy,
  framesFor,
  opensStripeConnect,
  createCspReportHandler,
  summarizeCspReports,
} from '../src/core/http/csp'
import { createLogger } from '../src/core/logger'
import { proxy } from '../src/core/http/proxy'
import { config as proxyConfig } from '../src/proxy'
import { parseSite } from '../src/core/site'

const directive = (policy: string, name: string) =>
  policy
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name} `)) ?? ''

void test('public pages: scripts only through the nonce, nothing from outside', () => {
  const policy = contentSecurityPolicy({ nonce: 'abc', admin: false, dev: false })
  assert.equal(directive(policy, 'script-src'), "script-src 'self' 'nonce-abc' 'strict-dynamic'")
  assert.equal(directive(policy, 'default-src'), "default-src 'self'")
  assert.equal(directive(policy, 'object-src'), "object-src 'none'")
  assert.equal(directive(policy, 'base-uri'), "base-uri 'self'")
  assert.equal(directive(policy, 'form-action'), "form-action 'self'")
  assert.equal(directive(policy, 'frame-ancestors'), "frame-ancestors 'self'")
  assert.equal(directive(policy, 'connect-src'), "connect-src 'self'")
  assert.equal(directive(policy, 'report-uri'), `report-uri ${CSP_REPORT_PATH}`)
  assert.equal(directive(policy, 'report-to'), 'report-to csp')
  assert.ok(!policy.includes('unsafe-eval'))
  assert.ok(!directive(policy, 'script-src').includes('unsafe-inline'))
  assert.ok(!policy.includes('jsdelivr'))
})

void test('administration: the same, plus the pinned Monaco editor of the JSON fields', () => {
  const policy = contentSecurityPolicy({ nonce: 'abc', admin: true, dev: false })
  assert.equal(
    directive(policy, 'script-src'),
    `script-src 'self' 'nonce-abc' ${PAYLOAD_THEME_SCRIPT} ${MONACO_CDN}`,
  )
  assert.ok(directive(policy, 'style-src').includes(MONACO_CDN))
  assert.ok(directive(policy, 'font-src').includes(MONACO_CDN))
  assert.ok(!policy.includes('unsafe-eval'))
  assert.ok(!directive(policy, 'script-src').includes('unsafe-inline'))
})

void test('administration: Payload’s inline theme script is allowed by its exact hash, nothing else inline', async (t) => {
  // Since Payload 3.97, the administration resolves the browser's theme before first paint with an
  // inline <script> of its own, without the request's nonce (@payloadcms/next, RootLayout ›
  // ResolveThemeOnClient, drawn when no theme cookie nor header says it). Its text is fixed (the
  // default theme): its hash is allowed, never 'unsafe-inline'. A Payload that changes it fails
  // here, with the new hash; one without it (before 3.97) says so, the hash then unused.
  const policy = contentSecurityPolicy({ nonce: 'abc', admin: true, dev: false })
  assert.ok(directive(policy, 'script-src').includes(PAYLOAD_THEME_SCRIPT))
  const site = contentSecurityPolicy({ nonce: 'abc', admin: false, dev: false })
  assert.ok(!directive(site, 'script-src').includes('sha256-'))
  // Not exported by the package: read from its file, as the Monaco test below reads Payload's.
  const themeFile = 'node_modules/@payloadcms/next/dist/layouts/Root/ResolveThemeOnClient.js'
  if (!existsSync(themeFile)) {
    t.skip('le Payload installé n’a pas de script de thème en ligne (avant 3.97)')
    return
  }
  // The element Payload draws: its inline text, as React writes it in the page, unescaped.
  const { ResolveThemeOnClient } = (await import(
    pathToFileURL(join(process.cwd(), themeFile)).href
  )) as {
    ResolveThemeOnClient: (props: { serverTheme: string }) => {
      props: { dangerouslySetInnerHTML?: { __html?: string } }
    }
  }
  const { defaultTheme } = (await import('@payloadcms/ui/shared')) as unknown as {
    defaultTheme: string
  }
  const body =
    ResolveThemeOnClient({ serverTheme: defaultTheme }).props.dangerouslySetInnerHTML?.__html ?? ''
  assert.equal(
    PAYLOAD_THEME_SCRIPT,
    `'sha256-${createHash('sha256').update(body).digest('base64')}'`,
  )
})

void test('Monaco is allowed at the exact version Payload loads', () => {
  const dir = 'node_modules/@payloadcms/ui/dist/exports/client'
  const loaded = new Set<string>()
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.js')))
    for (const match of readFileSync(join(dir, file), 'utf8').matchAll(
      /https:\/\/cdn\.jsdelivr\.net\/npm\/monaco-editor@[0-9.]+\/min\/vs/g,
    ))
      loaded.add(`${match[0]}/`)
  assert.deepEqual([...loaded], [MONACO_CDN])
})

void test('development adds eval for React debugging, never in production', () => {
  for (const admin of [false, true]) {
    assert.ok(contentSecurityPolicy({ nonce: 'a', admin, dev: true }).includes("'unsafe-eval'"))
    assert.ok(!contentSecurityPolicy({ nonce: 'a', admin, dev: false }).includes("'unsafe-eval'"))
  }
})

void test('the proxy sends a fresh nonce to Next.js and the same policy to the browser', () => {
  const page = (path: string) => proxy(new NextRequest(`http://localhost${path}`))
  const first = page('/fr')
  const second = page('/fr')
  const sent = first.headers.get('content-security-policy') ?? ''
  assert.equal(first.headers.get('x-middleware-request-content-security-policy'), sent)
  const nonce = /'nonce-([A-Za-z0-9+/=]+)'/.exec(sent)?.[1] ?? ''
  assert.ok(nonce.length >= 22, 'At least 128 random bits')
  assert.notEqual(second.headers.get('content-security-policy'), sent)
  assert.ok(!sent.includes('jsdelivr'))
  assert.ok(
    (page('/admin/collections/orders').headers.get('content-security-policy') ?? '').includes(
      MONACO_CDN,
    ),
  )
  assert.equal(first.headers.get('reporting-endpoints'), `csp="${CSP_REPORT_PATH}"`)
})

void test('reports, both formats: directive, blocked origin and page, tokens and queries removed', () => {
  const legacy = JSON.stringify({
    'csp-report': {
      'document-uri':
        'https://shop.example.test/admin/reset/0123456789abcdef0123456789abcdef01234567?x=1',
      'effective-directive': 'script-src-elem',
      'blocked-uri': 'https://evil.example/x.js?token=secret',
    },
  })
  assert.deepEqual(summarizeCspReports(legacy), [
    {
      directive: 'script-src-elem',
      blocked: 'https://evil.example',
      page: '/admin/reset/REDACTED',
    },
  ])
  const modern = JSON.stringify([
    {
      type: 'csp-violation',
      body: {
        documentURL: 'https://shop.example.test/fr/commande',
        effectiveDirective: 'script-src-elem',
        blockedURL: 'inline',
      },
    },
    { type: 'deprecation', body: {} },
  ])
  assert.deepEqual(summarizeCspReports(modern), [
    { directive: 'script-src-elem', blocked: 'inline', page: '/fr/commande' },
  ])
  const tracking = JSON.stringify({
    'csp-report': {
      'document-uri': 'https://shop.example.test/fr/commande/suivi/EX-2026-ABC123?t=1',
    },
  })
  assert.equal(summarizeCspReports(tracking)[0]?.page, '/fr/commande/suivi/REDACTED')
  assert.deepEqual(summarizeCspReports('not json'), [])
  const many = JSON.stringify(
    Array.from({ length: 50 }, () => ({
      type: 'csp-violation',
      body: { effectiveDirective: 'img-src' },
    })),
  )
  assert.equal(summarizeCspReports(many).length, 10)
})

function capture() {
  const lines: string[] = []
  const stream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(...String(chunk).split('\n').filter(Boolean))
      done()
    },
  })
  return { lines, log: createLogger(stream) }
}

const report = (body: string, length = String(body.length)) =>
  new Request('http://localhost/api/csp-report', {
    method: 'POST',
    headers: { 'content-type': 'application/csp-report', 'content-length': length },
    body,
  })

const one = JSON.stringify({
  'csp-report': {
    'document-uri': 'https://x.test/fr',
    'effective-directive': 'img-src',
    'blocked-uri': 'data',
  },
})

void test('the report endpoint logs one warning per violation, answers 204, and stays bounded', async () => {
  const { lines, log } = capture()
  let now = 0
  const handle = createCspReportHandler({ log, now: () => now, perMinute: 3 })
  for (let i = 0; i < 5; i++) assert.equal((await handle(report(one))).status, 204)
  await new Promise((resolve) => setImmediate(resolve))
  const entries = lines.map((line) => JSON.parse(line) as Record<string, string>)
  assert.equal(entries.length, 3, 'Rate limited')
  const first = entries[0] ?? {}
  assert.equal(first['level'], 'warn')
  assert.equal(first['msg'], 'csp violation')
  assert.equal(first['directive'], 'img-src')
  now = 61_000
  await handle(report(one))
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(lines.length, 4, 'A new minute, a new budget')
  assert.equal((await handle(report('x'.repeat(20_000)))).status, 413)
  assert.equal((await handle(report(one, '99999'))).status, 413)
})

void test('the administration shows no Gravatar (third-party request with a hash of the email)', () => {
  assert.match(readFileSync('src/core/payload/config.ts', 'utf8'), /avatar: 'default'/)
})

void test('malformed report arrays are ignored, not thrown on', () => {
  assert.deepEqual(summarizeCspReports('[null, 1, "x", {"type":"csp-violation","body":null}]'), [])
})

void test('a chunked report body (no Content-Length) is not read past the limit', async () => {
  const { log } = capture()
  const handle = createCspReportHandler({ log })
  let sent = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      sent += 4096
      if (sent > 1_000_000) controller.close()
      else controller.enqueue(new Uint8Array(4096))
    },
  })
  const request = new Request('http://localhost/api/csp-report', {
    method: 'POST',
    body,
    duplex: 'half',
  } as RequestInit)
  assert.equal((await handle(request)).status, 413)
  assert.ok(sent < 64 * 1024, `read ${sent} bytes`)
})

void test('a forged Server Action id is refused before Next.js, without an error log', () => {
  // Scanners post a fake `Next-Action` ("x", "0"…) to any page; Next.js refuses it
  // but logs an error each time. A real id is 42 hexadecimal characters.
  for (const forged of ['x', '0', '7f'.repeat(30), `${'a'.repeat(41)}g`]) {
    const response = proxy(
      new NextRequest('http://localhost/', { method: 'POST', headers: { 'next-action': forged } }),
    )
    assert.equal(response.status, 400, forged)
  }
  const real = proxy(
    new NextRequest('http://localhost/fr', {
      method: 'POST',
      headers: { 'next-action': '40'.concat('ab'.repeat(20)) },
    }),
  )
  assert.notEqual(real.status, 400)
  assert.ok(real.headers.get('Content-Security-Policy'), 'a real action goes on as usual')
  // The proxy runs on any path that carries the header, the root included.
  assert.ok(
    proxyConfig.matcher.some(
      (entry) =>
        typeof entry === 'object' &&
        entry.source === '/:path*' &&
        'has' in entry &&
        entry.has.some((rule) => rule.key === 'next-action'),
    ),
  )
})

void test('Stripe’s embedded components open only on the pages a site names, never in the administration', () => {
  const pages = ['/fr/compte/paiements', '/en/account/payments']
  assert.equal(opensStripeConnect('/fr/compte/paiements', pages), true)
  assert.equal(opensStripeConnect('/fr/compte/paiements/structure', pages), true)
  assert.equal(opensStripeConnect('/fr/compte', pages), false)
  assert.equal(opensStripeConnect('/fr/compte/paiementsx', pages), false)
  // Absent from a site's configuration: no page, as before.
  assert.equal(opensStripeConnect('/fr/compte/paiements'), false)
  const open = contentSecurityPolicy({
    nonce: 'abc',
    admin: false,
    dev: false,
    stripeConnect: true,
  })
  assert.equal(
    directive(open, 'frame-src'),
    'frame-src https://connect-js.stripe.com https://js.stripe.com',
  )
  assert.equal(
    directive(open, 'script-src'),
    "script-src 'self' 'nonce-abc' 'strict-dynamic' https://connect-js.stripe.com https://js.stripe.com",
  )
  assert.equal(directive(open, 'img-src'), "img-src 'self' data: blob: https://*.stripe.com")
  // Any other page, and the administration, keep frames closed.
  for (const policy of [
    contentSecurityPolicy({ nonce: 'abc', admin: false, dev: false }),
    contentSecurityPolicy({ nonce: 'abc', admin: true, dev: false, stripeConnect: true }),
  ]) {
    assert.equal(directive(policy, 'frame-src'), "frame-src 'none'")
    assert.equal(directive(policy, 'img-src'), "img-src 'self' data: blob:")
    assert.ok(!policy.includes('stripe.com'))
  }
})

void test('point 1: the pages a site names open their frames to its origins, and only them', () => {
  const pages = [
    { path: '/fr/cartes', origins: ["'self'"] },
    { path: '/en/cards', origins: ["'self'"] },
    { path: '/fr/cartes/carte', origins: ['https://maps.example.test'] },
  ]
  assert.deepEqual(framesFor('/fr/cartes', pages), ["'self'"])
  assert.deepEqual(framesFor('/fr/cartes/carte/12', pages), ["'self'", 'https://maps.example.test'])
  assert.deepEqual(framesFor('/fr/cartesx', pages), [])
  assert.deepEqual(framesFor('/fr/cartes'), [])
  const open = contentSecurityPolicy({ nonce: 'abc', admin: false, dev: false, frames: ["'self'"] })
  assert.equal(directive(open, 'frame-src'), "frame-src 'self'")
  // With Stripe's components in the same page, both.
  assert.equal(
    directive(
      contentSecurityPolicy({
        nonce: 'abc',
        admin: false,
        dev: false,
        stripeConnect: true,
        frames: ['https://maps.example.test'],
      }),
      'frame-src',
    ),
    'frame-src https://connect-js.stripe.com https://js.stripe.com https://maps.example.test',
  )
  // Never in the administration.
  assert.equal(
    directive(
      contentSecurityPolicy({ nonce: 'abc', admin: true, dev: false, frames: ["'self'"] }),
      'frame-src',
    ),
    "frame-src 'none'",
  )
})

void test('point 1: framePages accepts a path and its origins, refuses anything else', () => {
  const raw = JSON.parse(readFileSync('site.config.json', 'utf8')) as Record<string, unknown>
  const withFrames = (framePages: unknown) => ({
    ...raw,
    csp: { stripeConnectPages: [], framePages },
  })
  assert.deepEqual(
    parseSite(
      withFrames([{ path: '/fr/cartes', origins: ["'self'", 'https://maps.example.test'] }]),
    ).csp?.framePages,
    [{ path: '/fr/cartes', origins: ["'self'", 'https://maps.example.test'] }],
  )
  for (const bad of [
    [{ path: 'fr/cartes', origins: ["'self'"] }],
    [{ path: '/fr/cartes', origins: ['http://maps.example.test'] }],
    [{ path: '/fr/cartes', origins: ['*'] }],
    [{ path: '/fr/cartes', origins: ["'unsafe-inline'"] }],
    [{ path: '/fr/cartes', origins: [] }],
  ])
    assert.throws(() => parseSite(withFrames(bad)), JSON.stringify(bad))
})
