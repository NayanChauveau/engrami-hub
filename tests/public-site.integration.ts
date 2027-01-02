import { present } from './support/present'
import { passwordLogin, totpLogin } from './support/admin-session'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import sharp from 'sharp'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { site } from '../src/core/site'
import { fillEmptyLegalPages, legalPlaceholders } from '../src/site/legal-placeholders'
import { legalPath } from '../src/core/i18n/legal'
import { isMaintenancePage } from './support/maintenance'
import { openPath } from '../src/core/http/maintenance-paths'
import { SITE_SETTINGS_TTL_MS } from '../src/core/http/site-settings-cache'
import { modules } from '../src/modules'

// The core's public pages, whatever the site's home says or where `/fr` leads: maintenance, admin
// view, languages, legal pages, 404, crawl rules, headers and CSP. What the starter's own home
// shows (title, image, sharing) is checked by tests/site-home.integration.ts, which is the site's.

if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Une base isolée finissant par _test est requise.')
const origin = process.env['TEST_ORIGIN'] || 'http://localhost:3201'
const payload = await getPayload({ config })
try {
  const password = randomBytes(24).toString('hex')
  const account = await payload.create({
    collection: 'users',
    data: {
      email: `public-${randomBytes(6).toString('hex')}@example.test`,
      name: 'Test public',
      role: 'admin',
      password,
    },
  })
  const user = { ...account, collection: 'users' as const }
  const options = { overrideAccess: false, user }
  await payload.updateGlobal({
    ...options,
    slug: 'site-settings',
    locale: 'fr',
    data: { siteName: 'Atelier de test', footerText: 'Pied de page français' },
  })
  // The placeholder legal texts of src/site, as `pnpm db:seed` loads them; never overwritten. A site
  // whose own migrations already wrote its legal pages has nothing to fill: false from the first
  // call; otherwise true, then false.
  await fillEmptyLegalPages(payload)
  assert.equal(await fillEmptyLegalPages(payload), false, 'never twice, never over a written page')
  const orderApi = () =>
    fetch(`${origin}/api/commerce/access`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reference: 'inconnue', token: 'inconnu' }),
    })

  // A page every site has, and a sentence of it that only the real page shows.
  const notice = legalPath('fr', 'legalNotice')
  // What a legal page really holds: the placeholders, or the site's own texts written by its
  // migrations; its title, its first sentence and its version, as the page writes them (escaped).
  const escaped = (text: string) =>
    text
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#x27;')
  interface StoredPage {
    title?: string | null
    version?: string | null
    body?: { root?: { children?: { children?: { text?: string }[] }[] } } | null
  }
  const storedPage = async (locale: 'fr' | 'en', key: 'legalNotice' | 'terms' | 'privacy') => {
    const pages = (await payload.findGlobal({
      slug: 'legal-pages',
      locale,
      depth: 0,
    })) as unknown as Record<string, StoredPage | undefined>
    const page = pages[key]
    const placeholder = legalPlaceholders[locale][key]
    return {
      title: page?.title || placeholder.title,
      firstText: page?.body?.root?.children?.[0]?.children?.[0]?.text ?? placeholder.body[0] ?? '',
      version: page?.version ?? null,
    }
  }
  const real = `<h1>${escaped((await storedPage('fr', 'legalNotice')).title)}</h1>`
  const read = async (path: string, cookie?: string) =>
    (await fetch(origin + path, cookie ? { headers: { Cookie: cookie } } : {})).text()

  // Maintenance is on by default. It closes the shop window (the home page and any page not in
  // site.config.json `maintenance.openPaths`) to visitors; what the site opens stays open (the
  // starter: the legal pages, an order's pages and the API). Read from the site's own setting,
  // never assumed: a site kept closed (point 7 of the sites going up to prochaine) opens less.
  // Administrators see everything.
  const visitor = await read('/fr')
  assert.ok(isMaintenancePage(visitor), 'Page de maintenance pour les visiteurs')
  assert.ok(!visitor.includes('Mode maintenance'), 'Aucun bandeau pour les visiteurs')
  const legal = await read(notice)
  if (openPath(notice)) {
    assert.ok(!isMaintenancePage(legal), 'Pages légales ouvertes pendant la maintenance')
    assert.ok(legal.includes(real))
  } else assert.ok(isMaintenancePage(legal), 'Pages légales fermées, comme le site le règle')
  assert.equal(isMaintenancePage(await read('/en/privacy'), 'en'), !openPath('/en/privacy'))
  if (modules.some((entry) => entry.name === 'orders') && openPath('/api/commerce')) {
    const order = await orderApi()
    assert.notEqual(order.status, 503, 'API de commande ouverte pendant la maintenance')
  }
  assert.equal((await fetch(`${origin}/api/health`)).status, 200, 'Santé joignable')
  // The password alone does not open the shop window during maintenance: the TOTP code is required.
  const passwordOnly = await passwordLogin(origin, account.email, password)
  assert.ok(isMaintenancePage(await read('/fr', passwordOnly)), 'Maintenance sans code TOTP')
  const session = await totpLogin(origin, account.email, password)
  const adminCookie = session.cookie
  const adminView = await read(notice, adminCookie)
  assert.ok(adminView.includes(real), 'Site réel pour un administrateur')
  assert.ok(adminView.includes('Mode maintenance'), 'Bandeau de rappel pour l’administrateur')
  const adminHome = await read('/fr', adminCookie)
  assert.ok(!isMaintenancePage(adminHome) && adminHome.includes('Mode maintenance'))
  await payload.updateGlobal({ ...options, slug: 'site-settings', data: { maintenance: false } })
  // Saved by this script, not by the server: the server reads the settings again within
  // SITE_SETTINGS_TTL_MS (src/core/http/site-settings-cache.ts), as after a change by another process.
  const until = Date.now() + SITE_SETTINGS_TTL_MS + 2_000
  while (isMaintenancePage(await read('/fr')) && Date.now() < until)
    await new Promise((resolve) => setTimeout(resolve, 250))

  const initial = await fetch(`${origin}/`, { redirect: 'manual' })
  assert.equal(initial.status, 307)
  assert.equal(new URL(present(initial.headers.get('location')), origin).pathname, '/fr')
  // `/fr` and `/en` answer in their language, wherever the site leads them (its home or another page).
  for (const locale of ['fr', 'en'] as const) {
    const response = await fetch(`${origin}/${locale}`, {
      headers: { 'User-Agent': 'integration-test' },
    })
    assert.equal(response.status, 200, `/${locale}`)
    const html = await response.text()
    assert.match(html, new RegExp(`<html lang="${locale}"`))
    assert.ok(!isMaintenancePage(html, locale), `/${locale} ouvert aux visiteurs`)
  }

  const buffer = await sharp({
    create: { width: 400, height: 500, channels: 3, background: '#ccc6b5' },
  })
    .png()
    .toBuffer()
  const sharing = await payload.create({
    ...options,
    collection: 'media',
    locale: 'fr',
    data: { alt: 'Image de partage' },
    file: {
      data: buffer,
      mimetype: 'image/png',
      name: 'sharing-integration.png',
      size: buffer.length,
    },
  })
  assert.equal((await fetch(`${origin}/api/media/file/${sharing.filename}`)).status, 200)
  const readMetadata = async (path: string) => {
    const response = await fetch(origin + path, { headers: { 'User-Agent': 'Twitterbot' } })
    assert.equal(response.status, 200)
    return response.text()
  }
  // The icon of every public page: the site's file, then the one chosen in the settings.
  assert.ok((await readMetadata(notice)).includes('rel="icon" href="/site-icon.svg"'))
  assert.equal((await fetch(origin + '/site-icon.svg')).status, 200)
  await payload.updateGlobal({
    ...options,
    slug: 'site-settings',
    data: { favicon: sharing.id },
  })
  assert.ok(
    (await readMetadata(legalPath('en', 'privacy'))).includes(
      `rel="icon" href="/api/media/file/${sharing.filename}"`,
    ),
  )
  assert.equal((await fetch(`${origin}/de`)).status, 404)
  // The public contact address never reaches the HTML whole, nor as a mailto link: address
  // harvesters read the server HTML. A footer shows it with src/core/ui/ContactEmail.tsx, which
  // joins it in the browser once hydrated.
  const contact = `contact-${randomBytes(4).toString('hex')}@atelier-test.fr`
  await payload.updateGlobal({ ...options, slug: 'site-settings', data: { contactEmail: contact } })
  const withoutAddress = (path: string, html: string) => {
    assert.ok(!html.includes(contact), `${path} : adresse de contact en clair`)
    assert.ok(!html.includes(contact.replace('@', '\\u0040')), `${path} : adresse échappée`)
    assert.ok(!html.includes('mailto:'), `${path} : lien mailto dans le HTML du serveur`)
  }
  for (const path of ['/fr', '/en']) withoutAddress(path, await (await fetch(origin + path)).text())
  // Legal pages: what the site holds (placeholders from src/site, or its own texts), localized slugs, linked from every footer, crawl rules closed by default.
  for (const locale of ['fr', 'en'] as const)
    for (const key of ['legalNotice', 'terms', 'privacy'] as const) {
      const path = legalPath(locale, key)
      const response = await fetch(origin + path)
      assert.equal(response.status, 200, path)
      const html = await response.text()
      const stored = await storedPage(locale, key)
      assert.ok(html.includes(`<h1>${escaped(stored.title)}</h1>`), path)
      assert.ok(html.includes(escaped(stored.firstText)), `${path}: its text`)
      if (key === 'terms' && stored.version)
        assert.ok(html.includes(escaped(stored.version)), `${path}: version shown`)
      withoutAddress(path, html)
      assert.match(
        html,
        /<meta name="robots" content="noindex, nofollow"/,
        `${path} reste non indexée sans PUBLIC_INDEXING`,
      )
    }
  // A legal slug of the other language leads to the page in the URL's language.
  // A forged Server Action (scanners post `Next-Action: x` to any page) is refused before
  // Next.js, on the root as elsewhere: 400, and no error in the server's log.
  for (const path of ['/', '/fr', '/fr/mentions-legales']) {
    const forged = await fetch(origin + path, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Next-Action': 'x' },
    })
    assert.equal(forged.status, 400, `forged action on ${path}`)
  }
  const otherLanguage = await fetch(`${origin}/en/mentions-legales`, { redirect: 'manual' })
  assert.equal(otherLanguage.status, 307)
  assert.equal(
    new URL(otherLanguage.headers.get('location') ?? '', origin).pathname,
    '/en/legal-notice',
  )
  // Unknown URLs get a real 404, rendered on the server inside the public layout
  // (global-not-found), not Next's error shell.
  for (const [path, text, lang] of [
    ['/fr/page-inexistante/sous-page', 'Cette page est introuvable', 'fr'],
    ['/en/unknown-page', 'Back to the homepage', 'en'],
  ] as const) {
    const response = await fetch(origin + path)
    assert.equal(response.status, 404, path)
    const html = await response.text()
    assert.ok(html.includes(text), path)
    assert.ok(html.includes(`<html lang="${lang}"`) && !html.includes('__next_error__'), path)
    assert.match(html, /<meta name="robots" content="noindex/, path)
  }
  const robots = await fetch(`${origin}/robots.txt`)
  assert.match(await robots.text(), /Disallow: \//)
  assert.equal(
    await (await fetch(`${origin}/sitemap.xml`)).text().then((xml) => xml.includes('<loc>')),
    false,
  )
  const headers = (await fetch(`${origin}/fr`)).headers
  assert.equal(headers.get('x-content-type-options'), 'nosniff')
  assert.equal(headers.get('x-frame-options'), 'SAMEORIGIN')
  assert.equal(headers.get('x-powered-by'), null)
  // Production build: every script of the HTML pages carries this request's nonce (a page that
  // turned static would ship scripts without it, all blocked by the CSP), and no eval is allowed.
  const withOrders = modules.some((entry) => entry.name === 'orders')
  for (const path of [
    '/fr',
    ...(withOrders ? ['/en/commande/acces'] : []),
    '/fr/mentions-legales',
    '/admin/login',
  ]) {
    const response = await fetch(origin + path)
    const policy = response.headers.get('content-security-policy') ?? ''
    const nonce = /'nonce-([^']+)'/.exec(policy)?.[1]
    assert.ok(nonce, `${path} : CSP avec nonce`)
    assert.ok(!policy.includes('unsafe-eval'), `${path} : pas d'eval en production`)
    const html = await response.text()
    const blocks = [...html.matchAll(/(<script\b[^>]*>)([\s\S]*?)<\/script>/g)]
    const scripts = blocks.map(([, tag = '']) => tag)
    assert.ok(scripts.length > 0, `${path} : scripts présents`)
    // A script without the nonce passes only if the policy names its exact hash (Payload's theme,
    // src/core/http/csp.ts, PAYLOAD_THEME_SCRIPT); never 'unsafe-inline'.
    const hashed = (body: string) =>
      policy.includes(`'sha256-${createHash('sha256').update(body).digest('base64')}'`)
    for (const [, tag = '', body = ''] of blocks)
      if (!tag.includes('type="application/ld+json"'))
        assert.ok(
          tag.includes(`nonce="${nonce}"`) || (tag === '<script>' && hashed(body)),
          `${path} : script sans nonce ${tag}`,
        )
    // Audience measurement (site.config.json analytics): public pages only, allowed by their CSP.
    const host = site.analytics?.host
    const tracker = scripts.find((tag) => tag.includes('data-website-id=')) ?? ''
    if (!host || path.startsWith('/admin')) {
      assert.equal(tracker, '', `${path} : pas de mesure d’audience`)
      assert.ok(!/connect-src [^;]*https:/.test(policy), path)
      continue
    }
    assert.ok(tracker.includes(`src="${host}/script.js"`), path)
    assert.ok(tracker.includes(`data-website-id="${site.analytics?.websiteId ?? ''}"`), path)
    assert.ok(tracker.includes('defer') && tracker.includes('data-do-not-track="true"'), path)
    assert.ok(!tracker.includes('data-exclude-search'), `${path} : utm_* conservés`)
    assert.ok(policy.includes(`connect-src 'self' ${host}`), path)
  }
  assert.match(
    (await fetch(`${origin}/api/health`)).headers.get('content-security-policy') ?? '',
    /default-src 'none'.*sandbox/,
    'API : rien ne s’exécute dans une réponse servie depuis /api',
  )
  assert.equal(
    (await fetch(`${origin}/api/health`)).headers.get('x-robots-tag'),
    'noindex, nofollow',
  )
  if (withOrders)
    assert.equal(
      (await fetch(`${origin}/fr/commande/acces`)).headers.get('referrer-policy'),
      'no-referrer',
    )
  console.log(
    'Vérifications réussies : maintenance et indicateur admin, redirection, html lang, FR/EN, icône, pages légales, 404, robots, en-têtes et CSP.',
  )
} finally {
  await payload.destroy()
}
