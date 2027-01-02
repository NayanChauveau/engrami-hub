import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Writable } from 'node:stream'
import { afterEach, test } from 'node:test'
import { META_NAME, readConfig } from '../src/core/errors/browser'
import {
  MASK,
  scrubAddress,
  scrubBreadcrumb,
  scrubEvent,
  scrubText,
} from '../packages/errors/src/scrub.ts'
import {
  forwardLogged,
  loggedError,
  sentrySink,
  setErrorSink,
  type LoggedError,
  type ScopeLike,
} from '../src/core/errors/sink'
import { activeErrorTracking, sentryOptions } from '../src/core/errors/tracking'
import { sourceMapUpload } from '../src/core/errors/source-maps.mjs'
import { contentSecurityPolicy } from '../src/core/http/csp'
import { createLogger } from '../src/core/logger'
import { parseSite } from '../src/core/site'

const DSN = 'https://abc123@o1.ingest.de.sentry.io/42'
const identity = {
  displayName: 'Example',
  domain: 'example.test',
  locales: ['fr'],
  defaultLocale: 'fr',
}
const production = { NODE_ENV: 'production', APP_URL: 'https://example.test' }

afterEach(() => {
  setErrorSink(null)
})

void test('masks emails, IBANs, card and tax numbers in any text', () => {
  const text = scrubText(
    'Échec pour marie.durand+art@example.fr, IBAN FR76 3000 6000 0112 3456 7890 189, carte 4242 4242 4242 4242, numéro fiscal 1234567890123',
  )
  assert.doesNotMatch(text, /marie|durand|example\.fr/)
  assert.doesNotMatch(text, /FR76|3000 6000|4242|1234567890123/)
  assert.match(
    text,
    /^Échec pour \[masqué\], IBAN \[masqué\], carte \[masqué\], numéro fiscal \[masqué\]$/,
  )
})

void test('keeps Stripe identifiers, error codes and amounts', () => {
  const text = 'card_declined on pi_3QabcDEF123456789 (evt_1Nxyz, acct_1AbC) for 12000 cents'
  assert.equal(scrubText(text), text)
})

void test('addresses lose their query string, fragment and token segments', () => {
  assert.equal(
    scrubAddress('https://example.test/fr/p/Zk3x9QvL0aB7cD2eF5gH1iJ?utm=1#top'),
    `https://example.test/fr/p/${MASK}`,
  )
  assert.equal(scrubAddress('/fr/commande/suivi/EX-4821'), '/fr/commande/suivi/EX-4821')
  assert.equal(
    scrubAddress('/v1/payment_intents/pi_3QabcDEF123456789XYZabc'),
    '/v1/payment_intents/pi_3QabcDEF123456789XYZabc',
  )
  assert.equal(
    scrubText('GET /api/auth/magic-link/verify?token=abc&callbackURL=/fr failed'),
    'GET /api/auth/magic-link/verify failed',
  )
})

void test('a token made of parts joined by dots is masked whole; a file name or a version stays', () => {
  // Audit of a site made from the kit, 28 December 2026, B5: signed tokens such as
  // `L1.r.<order>.<signature>`, or a ticket's code `B1.<id>.<signature>`, passed in clear.
  assert.equal(
    scrubAddress('/api/billets/lien/L1.r.CMD-2026-ABC.Zk3uQvLaBcDeFgHiJkLmNoPqRsTuVwX'),
    `/api/billets/lien/${MASK}`,
  )
  assert.equal(
    scrubText('GET /api/billets/pdf/B1.4821.ZkuQvLaBcDeFgHiJkLmNoPqRsTuVwXyz failed'),
    `GET /api/billets/pdf/${MASK} failed`,
  )
  for (const kept of [
    '/media/lea-moreau-portrait.webp',
    '/v1.2.3/notes',
    '/fr/oeuvres/marees.d-hiver',
  ])
    assert.equal(scrubAddress(kept), kept)
})

void test('names of a holder, a buyer, a company or a customer are masked by their key', () => {
  // Same audit, I1: the name fields beyond firstName, lastName, fullName and displayName.
  const event = scrubEvent({
    extra: {
      holderName: 'Élise Martin',
      buyerName: 'Paul Roux',
      legal_name: 'Galerie des Marées SAS',
      companyName: 'Atelier Nord',
      customerName: 'Jo Durand',
      name: 'TypeError',
    },
  })
  assert.deepEqual(event.extra, {
    holderName: MASK,
    buyerName: MASK,
    legal_name: MASK,
    companyName: MASK,
    customerName: MASK,
    name: 'TypeError',
  })
})

void test('an event keeps what diagnoses and loses what identifies', () => {
  const event = scrubEvent({
    message: 'payout failed for jo@example.fr',
    exception: { values: [{ type: 'StripeError', value: 'No such account for jo@example.fr' }] },
    request: {
      method: 'POST',
      url: 'https://example.test/api/sales/pay/Zk3x9QvL0aB7cD2eF5gH1iJ?x=1',
      cookies: { session: 'secret' },
      headers: { authorization: 'Bearer t', cookie: 'a=b' },
      data: { email: 'jo@example.fr' },
      query_string: 'token=abc',
    },
    user: { id: 12, email: 'jo@example.fr', ip_address: '1.2.3.4', username: 'Jo' },
    extra: {
      reference: 'EX-4821',
      paymentIntent: 'pi_3QabcDEF123456789',
      payee: { email: 'jo@example.fr', firstName: 'Jo', iban: 'FR7630006000011234567890189' },
      taxId: '1234567890123',
      code: 'card_declined',
    },
    contexts: { os: { name: 'iOS' }, runtime: { name: 'node' } },
    tags: { chemin: 'argent', operation: 'versement' },
    breadcrumbs: [
      {
        message: 'fetch https://example.test/fr/p/Zk3x9QvL0aB7cD2eF5gH1iJ?y=2',
        data: { url: '/x?token=1' },
      },
    ],
    server_name: 'vps-1',
  })
  const json = JSON.stringify(event)
  assert.doesNotMatch(
    json,
    /jo@example|Bearer|secret|1\.2\.3\.4|FR76|1234567890123|Zk3x9|token=|"Jo"|vps-1/,
  )
  assert.deepEqual(event.user, { id: 12 })
  assert.deepEqual(event.request, {
    method: 'POST',
    url: `https://example.test/api/sales/pay/${MASK}`,
  })
  assert.equal((event.extra as Record<string, unknown>)['reference'], 'EX-4821')
  assert.equal((event.extra as Record<string, unknown>)['paymentIntent'], 'pi_3QabcDEF123456789')
  assert.equal((event.extra as Record<string, unknown>)['code'], 'card_declined')
  assert.deepEqual(event.contexts, { os: { name: 'iOS' }, runtime: { name: 'node' } })
  assert.deepEqual(event.tags, { chemin: 'argent', operation: 'versement' })
  assert.equal(event.exception.values[0]?.type, 'StripeError')
})

void test('breadcrumbs are cleaned too', () => {
  const crumb = scrubBreadcrumb({
    message: 'sent to a@b.fr',
    data: { email: 'a@b.fr', status: 500 },
  })
  assert.deepEqual(crumb, { message: `sent to ${MASK}`, data: { email: MASK, status: 500 } })
})

void test('on only for the deployed site, with tracking configured, in production', () => {
  const config = { identity, errorTracking: { dsn: DSN } }
  assert.deepEqual(activeErrorTracking(config, production), {
    dsn: DSN,
    origin: 'https://o1.ingest.de.sentry.io',
    environment: 'production',
    privatePages: { identity: { locales: ['fr'] }, modules: {}, analytics: { privatePaths: [] } },
  })
  assert.ok(activeErrorTracking(config, { ...production, APP_URL: 'https://www.example.test' }))
  assert.equal(
    activeErrorTracking(config, { ...production, APP_URL: 'http://localhost:8080' }),
    null,
  )
  assert.equal(activeErrorTracking(config, { ...production, NODE_ENV: 'development' }), null)
  assert.equal(activeErrorTracking(config, { NODE_ENV: 'production' }), null)
  assert.equal(activeErrorTracking({ identity }, production), null)
  assert.equal(activeErrorTracking({ identity, errorTracking: null }, production), null)
})

void test('SDK options: errors only, no personal data, the shared filter', () => {
  const tracking = activeErrorTracking({ identity, errorTracking: { dsn: DSN } }, production)
  assert.ok(tracking)
  const options = sentryOptions(tracking)
  assert.equal(options.sendDefaultPii, false)
  assert.equal('tracesSampleRate' in options, false)
  assert.equal('replaysSessionSampleRate' in options, false)
  assert.deepEqual(options.beforeSend({ user: { id: 1, email: 'x@y.fr' } }).user, { id: 1 })
})

void test('site.config.json accepts an https DSN only', () => {
  const raw = JSON.parse(readFileSync('site.config.json', 'utf8')) as Record<string, unknown>
  assert.equal(parseSite({ ...raw, errorTracking: { dsn: DSN } }).errorTracking?.dsn, DSN)
  assert.equal(parseSite({ ...raw, errorTracking: null }).errorTracking, null)
  assert.throws(
    () => parseSite({ ...raw, errorTracking: { dsn: 'http://abc@o1.example/1' } }),
    /errorTracking/,
  )
  assert.throws(
    () => parseSite({ ...raw, errorTracking: { dsn: 'https://o1.example/1' } }),
    /errorTracking/,
  )
})

void test('the error tracker origin is allowed for public pages only', () => {
  const directive = (admin: boolean) =>
    contentSecurityPolicy({
      nonce: 'n',
      admin,
      dev: false,
      errorTracking: 'https://o1.ingest.de.sentry.io',
    })
      .split('; ')
      .find((part) => part.startsWith('connect-src')) ?? ''
  assert.equal(directive(false), "connect-src 'self' https://o1.ingest.de.sentry.io")
  assert.equal(directive(true), "connect-src 'self'")
})

void test('reads a logged error from pino arguments', () => {
  const err = new Error('boom')
  assert.equal(loggedError(40, [{ err }, 'warn']), null)
  assert.deepEqual(loggedError(50, [{ err, reference: 'EX-1' }, 'refund_failed']), {
    level: 'error',
    message: 'refund_failed',
    error: err,
    fields: { err, reference: 'EX-1' },
  })
  assert.equal(loggedError(50, [err])?.message, 'boom')
  assert.equal(loggedError(50, [{ error: err }])?.error, err)
  assert.equal(loggedError(60, ['disk full'])?.level, 'fatal')
  assert.equal(loggedError(50, ['no error object'])?.error, null)
})

void test('every error line of the logger reaches the sink, warnings do not', () => {
  const reports: LoggedError[] = []
  setErrorSink((report) => reports.push(report))
  const lines: string[] = []
  const log = createLogger(
    new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk))
        done()
      },
    }),
  )
  log.warn({ reference: 'EX-1' }, 'slow')
  log.error(
    { err: new Error('stripe down'), chemin: 'argent', operation: 'remboursement' },
    'refund_failed',
  )
  log.child({ job: 'payouts' }).fatal('queue stuck')
  assert.equal(lines.length, 3)
  assert.deepEqual(
    reports.map((report) => [report.level, report.message, report.error?.message ?? null]),
    [
      ['error', 'refund_failed', 'stripe down'],
      ['fatal', 'queue stuck', null],
    ],
  )
})

void test('a failing sink never breaks the log', () => {
  setErrorSink(() => {
    throw new Error('tracker down')
  })
  assert.doesNotThrow(() => {
    forwardLogged(50, [{ err: new Error('x') }, 'y'])
  })
})

void test('the Sentry sink tags money paths and keeps the line as context', () => {
  const calls: unknown[][] = []
  const scope: ScopeLike = {
    setLevel: (level) => calls.push(['level', level]),
    setTag: (key, value) => calls.push(['tag', key, value]),
    setExtras: (extras) => calls.push(['extras', extras]),
    setExtra: (key, value) => calls.push(['extra', key, value]),
  }
  const sink = sentrySink({
    withScope: (callback) => {
      callback(scope)
    },
    captureException: (error) => calls.push(['exception', (error as Error).message]),
    captureMessage: (message) => calls.push(['message', message]),
  })
  const err = new Error('stripe down')
  sink({
    level: 'error',
    message: 'refund_failed',
    error: err,
    fields: { err, chemin: 'argent', operation: 'remboursement', reference: 'EX-1' },
  })
  sink({ level: 'fatal', message: 'queue stuck', error: null, fields: {} })
  assert.deepEqual(calls, [
    ['level', 'error'],
    ['tag', 'chemin', 'argent'],
    ['tag', 'operation', 'remboursement'],
    ['extras', { chemin: 'argent', operation: 'remboursement', reference: 'EX-1' }],
    ['extra', 'log', 'refund_failed'],
    ['exception', 'stripe down'],
    ['level', 'fatal'],
    ['extras', {}],
    ['message', 'queue stuck'],
  ])
})

void test('the browser reads its configuration from the page, or stays off', () => {
  const page = (content: string | null) => ({
    querySelector: (selector: string) =>
      selector === `meta[name="${META_NAME}"]` && content !== null
        ? ({ getAttribute: () => content } as unknown as Element)
        : null,
  })
  assert.deepEqual(readConfig(page(JSON.stringify({ dsn: DSN, environment: 'production' }))), {
    dsn: DSN,
    origin: 'https://o1.ingest.de.sentry.io',
    environment: 'production',
  })
  assert.equal(readConfig(page(null)), null)
  assert.equal(readConfig(page('not json')), null)
  assert.equal(readConfig(page('{"dsn":1}')), null)
})

// MES-005 (audit of 8 December 2026, B3): on a private page, the secret segments never reach the
// tracker, whatever the token looks like (a payment link token without digits, an order reference).
void test('MES-005: the private pages lose their secret segments, with or without digits', () => {
  const config = {
    identity,
    errorTracking: { dsn: DSN },
    modules: {
      orders: {
        trackingPath: '/{locale}/commande/suivi/{reference}',
        accessPath: '/{locale}/commande/acces',
      },
    },
    analytics: { privatePaths: ['/{locale}/p/*'] },
  }
  const tracking = activeErrorTracking(config, production)
  assert.ok(tracking)
  const options = sentryOptions(tracking)
  const token = 'lienDePaiementSansAucunChiffre'
  const event = options.beforeSend({
    request: { method: 'GET', url: `https://example.test/fr/p/${token}` },
    transaction: '/fr/commande/suivi/EX-4821',
    message: `Échec sur https://example.test/fr/p/${token}`,
    breadcrumbs: [{ message: 'navigation', data: { to: `/fr/p/${token}`, from: '/fr/oeuvres' } }],
  })
  const sent = JSON.stringify(event)
  assert.doesNotMatch(sent, new RegExp(token))
  assert.doesNotMatch(sent, /EX-4821/)
  assert.match(sent, /\/fr\/oeuvres/)
  const crumb = options.beforeBreadcrumb({ data: { url: `/fr/p/${token}?x=1` } })
  assert.doesNotMatch(JSON.stringify(crumb), new RegExp(token))

  // The browser gets the same list of private pages from the page itself.
  const content = JSON.stringify(tracking)
  const page = {
    querySelector: () => ({ getAttribute: () => content }) as unknown as Element,
  }
  const browser = readConfig(page)
  assert.ok(browser)
  const fromBrowser = sentryOptions(browser).beforeSend({
    request: { url: `https://example.test/fr/p/${token}` },
  })
  assert.doesNotMatch(JSON.stringify(fromBrowser), new RegExp(token))
})

void test('the release of the image names its errors, on the server and in the browser', () => {
  const config = { identity, errorTracking: { dsn: DSN } }
  const tracking = activeErrorTracking(config, { ...production, SENTRY_RELEASE: 'abc123' })
  assert.equal(tracking?.release, 'abc123')
  assert.ok(tracking)
  assert.equal(sentryOptions(tracking).release, 'abc123')
  // Without one (a local build), no release: Sentry groups the events without it.
  const local = activeErrorTracking(config, production)
  assert.ok(local)
  assert.equal('release' in local, false)
  assert.equal('release' in sentryOptions(local), false)
  const page = (content: string) => ({
    querySelector: () => ({ getAttribute: () => content }) as unknown as Element,
  })
  const json = JSON.stringify({ dsn: DSN, environment: 'production', release: 'abc123' })
  assert.equal(readConfig(page(json))?.release, 'abc123')
})

void test('source maps go to Sentry only when the site names its project and the build has the token', () => {
  const sourceMaps = { org: 'example', project: 'example-site', url: 'https://de.sentry.io/' }
  const site = { errorTracking: { dsn: DSN, sourceMaps } }
  const env = { SENTRY_AUTH_TOKEN: 'token', SENTRY_RELEASE: 'abc123' }
  const upload = sourceMapUpload(site, env)
  assert.ok(upload)
  assert.equal(upload.org, 'example')
  assert.equal(upload.project, 'example-site')
  assert.equal(upload.sentryUrl, 'https://de.sentry.io/')
  assert.equal(upload.authToken, 'token')
  assert.deepEqual(upload.release, { name: 'abc123', inject: false })
  // The client maps leave the image once sent: the public pages never serve them.
  assert.equal(upload.sourcemaps.deleteSourcemapsAfterUpload, true)
  assert.equal(upload.telemetry, false)
  // A failed upload never fails the build: the site still ships, with unreadable stacks.
  assert.equal(typeof upload.errorHandler, 'function')
  // Off by default: no project named, no token (a pull request, a local build), no tracking.
  assert.equal(sourceMapUpload({ errorTracking: { dsn: DSN } }, env), null)
  assert.equal(sourceMapUpload(site, { SENTRY_RELEASE: 'abc123' }), null)
  assert.equal(sourceMapUpload(site, { ...env, SENTRY_AUTH_TOKEN: '' }), null)
  assert.equal(sourceMapUpload({}, env), null)
  assert.equal(sourceMapUpload(site, { SENTRY_AUTH_TOKEN: 'token' })?.release, undefined)
})

void test('site.config.json names the Sentry project of its source maps, or nothing', () => {
  const raw = JSON.parse(readFileSync('site.config.json', 'utf8')) as Record<string, unknown>
  const sourceMaps = { org: 'example', project: 'example-site', url: 'https://de.sentry.io/' }
  const parsed = parseSite({ ...raw, errorTracking: { dsn: DSN, sourceMaps } })
  assert.deepEqual(parsed.errorTracking?.sourceMaps, sourceMaps)
  assert.equal(
    parseSite({ ...raw, errorTracking: { dsn: DSN } }).errorTracking?.sourceMaps,
    undefined,
  )
  for (const wrong of [
    { org: 'example' },
    { ...sourceMaps, url: 'http://de.sentry.io/' },
    { ...sourceMaps, token: 'never here' },
  ])
    assert.throws(
      () => parseSite({ ...raw, errorTracking: { dsn: DSN, sourceMaps: wrong } }),
      /errorTracking/,
    )
})
