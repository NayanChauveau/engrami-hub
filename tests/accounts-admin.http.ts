// A signed-in visitor who opens /admin ends on /admin/unauthorized: never on a second factor page,
// never in a redirect loop. Run twice by tests/run.mjs: payload-totp active (production build,
// ADMIN_TOTP=active) and bypassed (the local administrator's next dev, ADMIN_TOTP=bypassed).
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { z } from 'zod'
import { isMaintenancePage } from './support/maintenance'
import { passwordLogin, setCookie } from './support/admin-session'
import { present } from './support/present'
import { openPath } from '../src/core/http/maintenance-paths'
import { newTotpSecret, totpCode } from './support/totp'
import { site as siteConfig } from '../src/core/site'
import { reviewAccountOn } from '../src/modules/accounts/review-account-switch'
import { modules } from '../src/modules'

const origin = present(process.env['TEST_ORIGIN'])
if (!['localhost', '127.0.0.1'].includes(new URL(origin).hostname))
  throw new Error('Tests HTTP locaux uniquement.')
const mailbox = present(process.env['ACCOUNTS_TEST_MAILBOX'])
const mode = z.enum(['active', 'bypassed']).parse(process.env['ADMIN_TOTP'])

// Its own client addresses (TEST-NET-3): the production limiter keys on them.
let lastAddress = 0
const headers = (cookie?: string) => ({
  'x-real-ip': `203.0.113.${String(++lastAddress)}`,
  // As a browser sends it with its cookies: the visitor strategy ignores cross-site requests.
  ...(cookie ? { Cookie: cookie, 'Sec-Fetch-Site': 'same-origin' } : {}),
})
// The links only: the same mailbox also receives sign-in codes (tests/accounts.http.ts).
const mailSchema = z.object({ kind: z.string(), to: z.string(), url: z.string().optional() })

async function signIn(email: string) {
  const requested = await fetch(`${origin}/api/auth/sign-in/magic-link`, {
    method: 'POST',
    headers: { ...headers(), Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, callbackURL: '/fr/compte' }),
  })
  assert.equal(requested.status, 200, 'magic link requested (site open to visitors)')
  const mails = (await readFile(mailbox, 'utf8'))
    .split('\n')
    .filter(Boolean)
    .map((line) => mailSchema.parse(JSON.parse(line) as unknown))
  const mail = present(mails.filter((entry) => entry.to === email && entry.url).at(-1))
  const opened = await fetch(present(mail.url), { redirect: 'manual', headers: headers() })
  assert.equal(opened.status, 302)
  const cookie = opened.headers
    .getSetCookie()
    .find((line) => line.startsWith('customer.session_token=') && !/Max-Age=0/i.test(line))
  return present(cookie?.split(';')[0])
}

/**
 * Follows the redirects of a page by hand: HTTP ones, and those of a page whose streaming had begun,
 * which Next.js sends in the page's React payload (`NEXT_REDIRECT` digest, followed by the browser)
 * or as `<meta id="__next-page-redirect">`. Fails on a loop or after too many hops.
 */
async function visit(path: string, cookie?: string) {
  const visited = [path]
  for (;;) {
    const response = await fetch(`${origin}${path}`, {
      redirect: 'manual',
      headers: headers(cookie),
    })
    const html = response.status === 200 ? await response.text() : ''
    const streamed =
      /NEXT_REDIRECT;(?:replace|push);([^;"\\]+);\d{3};/.exec(html)?.[1] ??
      /<meta id="__next-page-redirect" http-equiv="refresh" content="\d+;url=([^"]+)"/
        .exec(html)?.[1]
        ?.replaceAll('&amp;', '&')
    const location = response.headers.get('location') ?? streamed ?? null
    if (!location) return { status: response.status, html, visited }
    const next = new URL(location, origin)
    assert.equal(next.origin, origin, `redirect off site: ${location}`)
    path = `${next.pathname}${next.search}`
    assert.ok(!visited.includes(path), `redirect loop: ${[...visited, path].join(' → ')}`)
    visited.push(path)
    assert.ok(visited.length <= 5, `too many redirects: ${visited.join(' → ')}`)
  }
}

/**
 * The review account (compte de démonstration) against the production build: drawn by a verified
 * administrator only, shown once, kept as an HMAC, refused for another address, once expired or
 * revoked (sessions closed), blocked after ten wrong codes, never in the server's log.
 */
async function reviewAccountChecks(admin: string, passwordOnly: string) {
  const db = new pg.Client({ connectionString: present(process.env['DATABASE_URL']) })
  await db.connect()
  // The server's own log (tests/run.mjs, withServer): the suite's whole log has durations of six
  // digits too, and a code drawn here matched one about once in a hundred runs.
  const serverLog = present(process.env['SERVER_LOG'])
  const json = (cookie?: string) => ({
    ...headers(cookie),
    Origin: origin,
    'Content-Type': 'application/json',
  })
  const post = (path: string, body: unknown, cookie?: string) =>
    fetch(`${origin}/api/globals/review-account${path}`, {
      method: 'POST',
      headers: json(cookie),
      body: JSON.stringify(body),
    })
  const auth = (path: string, body: unknown) =>
    fetch(`${origin}/api/auth/${path}`, {
      method: 'POST',
      headers: json(),
      body: JSON.stringify(body),
    })
  const askCode = (email: string) =>
    auth('email-otp/send-verification-otp', { email, type: 'sign-in' })
  const typeCode = (email: string, otp: string) => auth('sign-in/email-otp', { email, otp })
  const sessionOf = (response: Response) =>
    response.headers
      .getSetCookie()
      .find((line) => line.startsWith('customer.session_token=') && !/Max-Age=0/i.test(line))
      ?.split(';')[0]
  const signedInAs = async (cookie: string) => {
    const response = await fetch(`${origin}/api/auth/get-session`, { headers: headers(cookie) })
    const body = z
      .object({ user: z.object({ email: z.string() }) })
      .nullable()
      .parse(await response.json())
    return body?.user.email
  }
  const draw = async (days = 2) => {
    const response = await post('/code', { days }, admin)
    assert.equal(response.status, 200, 'code drawn')
    assert.match(present(response.headers.get('cache-control')), /no-store/)
    return z
      .object({ code: z.string().regex(/^\d{6}$/), expiresAt: z.string() })
      .parse(await response.json())
  }
  const codes: string[] = []
  const reviewer = `relecture-${randomBytes(6).toString('hex')}@example.test`
  try {
    // No address yet: nothing to draw.
    assert.equal((await post('/code', { days: 2 }, admin)).status, 400)
    assert.equal((await post('', { email: reviewer.toUpperCase() }, admin)).status, 200)
    // Neither a visitor, nor anyone, nor a password without its second factor reads or draws.
    assert.equal(
      (await fetch(`${origin}/api/globals/review-account`, { headers: headers() })).status,
      403,
    )
    assert.equal((await post('/code', { days: 2 })).status, 403)
    assert.equal((await post('/code', { days: 2 }, passwordOnly)).status, 403)
    assert.equal((await post('/revoke', {}, passwordOnly)).status, 403)
    // 30 days at most, one at least.
    assert.equal((await post('/code', { days: 31 }, admin)).status, 400)
    assert.equal((await post('/code', { days: 0 }, admin)).status, 400)

    const first = await draw()
    codes.push(first.code)
    assert.ok(new Date(first.expiresAt).getTime() <= Date.now() + 2 * 86_400_000 + 60_000)
    // The administration reads the address and the end date, never the code nor its HMAC.
    const read = await fetch(`${origin}/api/globals/review-account`, { headers: headers(admin) })
    const readText = await read.text()
    assert.equal(read.status, 200)
    assert.ok(readText.includes(reviewer), 'address saved in lowercase')
    assert.ok(!readText.includes('codeDigest') && !readText.includes(first.code))
    const stored = await db.query<{ code_digest: string }>('SELECT code_digest FROM review_account')
    assert.match(present(stored.rows[0]?.code_digest), /^[0-9a-f]{64}$/)

    // Asking for a code: the same answer as any address, and no email.
    assert.equal((await askCode(reviewer)).status, 200)
    const mails = (await readFile(mailbox, 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map((line) => mailSchema.parse(JSON.parse(line) as unknown))
    assert.ok(!mails.some((mail) => mail.to.toLowerCase() === reviewer), 'no email to it')
    // The drawn code signs in, as the app does it.
    const signedIn = await typeCode(reviewer, first.code)
    assert.equal(signedIn.status, 200)
    assert.equal(await signedInAs(present(sessionOf(signedIn))), reviewer)
    // Another address with this code: refused.
    const other = `autre-${randomBytes(6).toString('hex')}@example.test`
    assert.equal((await askCode(other)).status, 200)
    assert.notEqual((await typeCode(other, first.code)).status, 200)
    // Expired, or an end date beyond 30 days written by hand: refused.
    await db.query(`UPDATE review_account SET expires_at = now() - interval '1 minute'`)
    assert.notEqual((await typeCode(reviewer, first.code)).status, 200)
    await db.query(`UPDATE review_account SET expires_at = now() + interval '40 days'`)
    assert.notEqual((await typeCode(reviewer, first.code)).status, 200)

    // Revoked: the code no longer signs in, and the account's sessions are closed.
    const second = await draw()
    codes.push(second.code)
    const session = present(sessionOf(await typeCode(reviewer, second.code)))
    assert.equal(await signedInAs(session), reviewer)
    assert.equal((await post('/revoke', {}, admin)).status, 200)
    assert.equal(await signedInAs(session), undefined, 'sessions closed')
    assert.notEqual((await typeCode(reviewer, second.code)).status, 200)

    // Ten wrong codes in the hour: the right one is refused too (limit per address).
    const third = await draw()
    codes.push(third.code)
    const wrong = third.code === '000000' ? '111111' : '000000'
    for (let attempt = 0; attempt < 10; attempt++)
      assert.notEqual((await typeCode(reviewer, wrong)).status, 200)
    const blocked = await typeCode(reviewer, third.code)
    assert.equal(blocked.status, 429)
    assert.equal(sessionOf(blocked), undefined)

    // The server's log says who drew a code, never the code.
    const output = await readFile(serverLog, 'utf8')
    assert.ok(output.includes('Code du compte de démonstration tiré'), 'the draw is logged')
    for (const code of codes)
      assert.ok(!new RegExp(`(?<!\\d)${code}(?!\\d)`).test(output), 'a review code was logged')
  } finally {
    await post('/revoke', {}, admin)
    await db.end()
  }
}

// The second factor is what this run says: its endpoints exist only while payload-totp is on.
const verify = await fetch(`${origin}/api/verify-totp`, {
  method: 'POST',
  headers: { ...headers(), Origin: origin, 'Content-Type': 'application/json' },
  body: '{}',
})
assert.equal(verify.status === 404, mode === 'bypassed', `payload-totp ${mode}`)

// Nobody signed in: Payload's login page (or first account page, no administrator here), as before.
{
  const { status, visited } = await visit('/admin')
  assert.equal(status, 200)
  assert.match(present(visited.at(-1)), /^\/admin\/(login|create-first-user)/)
}

// A visitor: /admin/unauthorized, with a way back to the site instead of a logout that cannot end
// its session; the visitor stays signed in.
{
  const cookie = await signIn(`admin-visitor-${mode}-${String(Date.now())}@example.test`)
  // The enrolment page exists only while payload-totp is on.
  const starts = [
    '/admin',
    '/admin/collections/users',
    ...(mode === 'active' ? ['/admin/setup-totp'] : []),
  ]
  for (const start of starts) {
    const { status, html, visited } = await visit(start, cookie)
    assert.equal(status, 200, visited.join(' → '))
    assert.equal(visited.at(-1), '/admin/unauthorized', visited.join(' → '))
    assert.ok(!visited.slice(1).some((path) => /totp|login/.test(path)), visited.join(' → '))
    const route = visited.join(' → ')
    assert.ok(
      !html.includes('href="/admin/logout"'),
      `Payload's logout shown to a visitor: ${route}`,
    )
    if (siteConfig.modules.accounts?.adminSignIn === true) {
      // modules.accounts.adminSignIn: the page's own button signs in as an administrator (it closes
      // the visitor session first); the way back to the site is the second button.
      assert.ok(
        /Se connecter comme administrateur|Sign in as an administrator/.test(html),
        `no administrator sign-in: ${route}`,
      )
      assert.match(html, /class="[^"]*\bunauthorized__button\b[^"]*"[^>]*>/, route)
      assert.match(html, /href="\/"/, `no way back to the site: ${route}`)
    } else
      // The page's own button (Payload's classes) leads to the site.
      assert.match(html, /class="[^"]*\bunauthorized__button\b[^"]*" href="\/"/, route)
    assert.ok(/Retour au site|Back to the website/.test(html), `no way back to the site: ${route}`)
  }
  // GraphQL is off: a visitor session gets nothing from it either.
  const graphql = await fetch(`${origin}/api/graphql`, {
    method: 'POST',
    headers: { ...headers(cookie), Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: '{ Customers { docs { id email } } }' }),
  })
  const graphqlText = await graphql.text()
  assert.ok(!graphqlText.includes('admin-visitor-'), 'GraphQL returns no customer')
  assert.ok(graphql.status >= 400 || graphqlText.includes('"errors"'), 'GraphQL refused')
  const session = await fetch(`${origin}/api/auth/get-session`, { headers: headers(cookie) })
  const body = z
    .object({ user: z.object({ email: z.string() }) })
    .nullable()
    .parse(await session.json())
  assert.ok(body?.user.email.startsWith('admin-visitor-'))
}

// An administrator who is also signed in as a visitor (both cookies) is the administrator: the
// second factor pages, the administration and the site behind maintenance, never unauthorized.
{
  const visitorEmail = `admin-both-${mode}-${String(Date.now())}@example.test`
  const visitorCookie = await signIn(visitorEmail)
  const email = `admin-both-${mode}-${String(Date.now())}@example.test`
  const password = randomBytes(18).toString('hex')
  // No administrator exists on this site yet (the anonymous /admin above offered the first one).
  const registered = await fetch(`${origin}/api/users/first-register`, {
    method: 'POST',
    headers: { ...headers(), Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, name: 'Administrateur', role: 'admin' }),
  })
  assert.equal(registered.status, 200, 'first administrator')
  const json = (cookie: string) => ({
    ...headers(cookie),
    Origin: origin,
    'Content-Type': 'application/json',
  })
  const ends = async (path: string, cookie: string, expected: string) => {
    const { status, visited } = await visit(path, cookie)
    assert.equal(status, 200, visited.join(' → '))
    assert.equal(visited.at(-1)?.split('?')[0], expected, visited.join(' → '))
    assert.ok(!visited.includes('/admin/unauthorized'), visited.join(' → '))
  }
  const site = async (cookie: string) => (await visit('/fr', cookie)).html
  const hidden = (html: string) => isMaintenancePage(html)

  let admin = `${await passwordLogin(origin, email, password)}; ${visitorCookie}`
  // With the second factor on, a password session that has not entered its code yet.
  let passwordOnly: string | undefined
  if (mode === 'active') {
    // Password only, not enrolled: the enrolment page, and its endpoint takes the code.
    await ends('/admin', admin, '/admin/setup-totp')
    await ends('/admin/setup-totp', admin, '/admin/setup-totp')
    const secret = newTotpSecret()
    const enrolled = await fetch(`${origin}/api/setup-totp`, {
      method: 'POST',
      headers: json(admin),
      body: JSON.stringify({ secret, token: totpCode(secret) }),
    })
    assert.deepEqual(await enrolled.json(), { ok: true }, 'setup-totp with both cookies')
    // A new password session: the verification page, and its endpoint takes the code.
    passwordOnly = `${await passwordLogin(origin, email, password)}; ${visitorCookie}`
    await ends('/admin', passwordOnly, '/admin/verify-totp')
    await ends('/admin/verify-totp', passwordOnly, '/admin/verify-totp')
    const verified = await fetch(`${origin}/api/verify-totp`, {
      method: 'POST',
      headers: json(passwordOnly),
      body: JSON.stringify({ token: totpCode(secret) }),
    })
    assert.deepEqual(await verified.json(), { ok: true }, 'verify-totp with both cookies')
    admin = `${passwordOnly}; payload-totp=${present(setCookie(verified, 'payload-totp'))}`
  }
  await ends('/admin', admin, '/admin')
  const toggle = async (maintenance: boolean, maintenanceTesters = '') => {
    const response = await fetch(`${origin}/api/globals/site-settings`, {
      method: 'POST',
      headers: json(admin),
      body: JSON.stringify({ maintenance, maintenanceTesters }),
    })
    assert.equal(response.status, 200, `maintenance ${String(maintenance)}`)
  }
  // Signed in before maintenance: an account outside the « Comptes de test » list.
  const other = await signIn(`admin-other-${mode}-${String(Date.now())}@example.test`)
  await toggle(true)
  try {
    assert.ok(!hidden(await site(admin)), 'the administrator sees the site behind maintenance')
    if (passwordOnly) assert.ok(hidden(await site(passwordOnly)), 'a password alone is not enough')
    assert.ok(hidden(await site(visitorCookie)), 'the visitor sees the maintenance page')
    // What the site opens during maintenance stays open (the starter: signing in, an order's pages
    // and the legal pages); what it does not, a site kept closed for instance, shows maintenance.
    // An order's page exists only with the orders module (a site without it answers 404 there).
    const withOrders = modules.some((entry) => entry.name === 'orders')
    for (const path of [
      '/fr/compte/connexion',
      ...(withOrders ? ['/fr/commande/acces'] : []),
      '/fr/mentions-legales',
    ]) {
      const page = await visit(path, '')
      if (!openPath(path)) {
        assert.ok(hidden(page.html), `${path} closed, as the site says`)
        continue
      }
      assert.equal(page.status, 200, path)
      assert.ok(!hidden(page.html), `${path} stays open during maintenance`)
    }
    // Signing in without a session: Better Auth answers (here, refuses the address), not maintenance.
    const signIn = await fetch(`${origin}/api/auth/sign-in/magic-link`, {
      method: 'POST',
      headers: { ...headers(), Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'pas-une-adresse', callbackURL: '/fr/compte' }),
    })
    if (openPath('/api/auth/sign-in/magic-link')) {
      assert.notEqual(signIn.status, 503, 'signing in stays open during maintenance')
      assert.ok(signIn.status >= 400 && signIn.status < 500, String(signIn.status))
    } else assert.equal(signIn.status, 503, 'signing in closed, as the site says')
    // A visitor's account in the « Comptes de test » list uses the real site; the list stays private.
    await toggle(true, `autre@example.test\n${visitorEmail.toUpperCase()}`)
    assert.ok(!hidden(await site(visitorCookie)), 'a test account sees the site behind maintenance')
    assert.ok(hidden(await site(other)), 'an account outside the list still sees maintenance')
    for (const cookie of ['', visitorCookie]) {
      const settings = await fetch(`${origin}/api/globals/site-settings`, {
        headers: headers(cookie),
      })
      assert.equal(settings.status, 200)
      assert.ok(!('maintenanceTesters' in (await settings.json())), 'the list is never public')
    }
  } finally {
    await toggle(false)
  }
  // The review account needs the production limits and the second factor: this run only, and
  // only on a site that has one (modules.accounts.reviewAccount).
  if (mode === 'active' && reviewAccountOn(siteConfig))
    await reviewAccountChecks(admin, present(passwordOnly))
}

console.log(
  `Visiteur sur /admin : /admin/unauthorized, sans boucle ; administrateur avec les deux cookies reconnu (double authentification ${mode}).`,
)
