// Sign-in by code, and by magic link where the site opens it (`modules.accounts.methods`, CPT-097),
// against the production build served by `next start` (tests/run.mjs).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import pg from 'pg'
import { z } from 'zod'
import { present } from './support/present'
import { linkOpen, signInByCode } from './support/code-sign-in'
import { untilServerReads } from './support/maintenance'
import { openPath } from '../src/core/http/maintenance-paths'
import {
  NETWORK_LIMITS,
  networkLimitKeys,
} from '../src/modules/accounts/adapters/better-auth/email-limits'

const origin = present(process.env['TEST_ORIGIN'])
if (!['localhost', '127.0.0.1'].includes(new URL(origin).hostname))
  throw new Error('Tests HTTP locaux uniquement.')
const mailbox = present(process.env['ACCOUNTS_TEST_MAILBOX'])
// What the server wrote, its own log (tests/run.mjs, withServer), not the suite's whole log.
const serverLog = present(process.env['SERVER_LOG'])
const connectionString = present(process.env['DATABASE_URL'])
if (!new URL(connectionString).pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise.')

const mailSchema = z.object({
  kind: z.string(),
  to: z.string(),
  locale: z.string(),
  subject: z.string(),
  text: z.string(),
  url: z.string().optional(),
  code: z.string().optional(),
})
// The production limiter keys on the client address: each case has its own (TEST-NET-2).
let lastAddress = 0
const address = () => `198.51.100.${String(++lastAddress)}`
const unique = (name: string) => `${name}-${String(Date.now())}-${String(lastAddress)}@example.test`
const tokens: string[] = []

function signInRequest(body: unknown, ip = address()) {
  return fetch(`${origin}/api/auth/sign-in/magic-link`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', 'x-real-ip': ip },
    body: JSON.stringify(body),
  })
}
/** A new visitor signed in by a code, the way every site opens: their session cookie. */
const signIn = (email: string) =>
  signInByCode({ origin, mailbox, headers: () => ({ 'x-real-ip': address() }) }, email)
/** Asks a sign-in code for `email`, the way every site opens. */
const askCode = (email: string, ip = address()) =>
  fetch(`${origin}/api/auth/email-otp/send-verification-otp`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', 'x-real-ip': ip },
    body: JSON.stringify({ email, type: 'sign-in' }),
  })
/** Asks an email to sign in: a link where the site opens it, else a code (both limited alike). */
const sendRequest = (email: string, ip = address()) =>
  linkOpen ? signInRequest({ email, callbackURL: '/fr' }, ip) : askCode(email, ip)
async function mails() {
  // No email sent yet: the server has not written its mailbox.
  const text = await readFile(mailbox, 'utf8').catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw error
  })
  const lines = text.split('\n').filter(Boolean)
  return lines.map((line) => mailSchema.parse(JSON.parse(line) as unknown))
}
async function lastMail(to: string) {
  const mail = present((await mails()).filter((entry) => entry.to === to && entry.url).at(-1))
  const url = present(mail.url)
  const token = present(new URL(url).searchParams.get('token'))
  tokens.push(token)
  return { ...mail, url, token }
}
function open(url: string, cookie?: string) {
  return fetch(url, {
    redirect: 'manual',
    headers: { 'x-real-ip': address(), ...(cookie ? { Cookie: cookie } : {}) },
  })
}
/** `name=value` of the visitor's session cookie set by a response, if any. */
function sessionCookie(response: Response) {
  const cookie = response.headers
    .getSetCookie()
    .find((line) => line.startsWith('customer.session_token=') && !/Max-Age=0/i.test(line))
  return cookie?.split(';')[0]
}
async function sessionEmail(cookie: string) {
  const response = await fetch(`${origin}/api/auth/get-session`, {
    headers: { Cookie: cookie, 'x-real-ip': address() },
  })
  assert.equal(response.status, 200)
  const body: unknown = await response.json()
  return z
    .object({ user: z.object({ email: z.string() }) })
    .nullable()
    .parse(body)?.user.email
}

const client = new pg.Client({ connectionString })
await client.connect()
/** The administration's "Site en maintenance" box (tests/run.mjs unticks it before the server). */
async function maintenance(on: boolean) {
  const updated = await client.query('UPDATE site_settings SET maintenance = $1', [on])
  assert.equal(updated.rowCount, 1)
  await untilServerReads(origin, on)
}
try {
  // magic link signs in and lands on /fr/compte (and /en/compte in English)
  for (const [locale, subject] of linkOpen
    ? ([
        ['fr', /connexion/i],
        ['en', /sign-in/i],
      ] as const)
    : []) {
    const email = unique(`visitor-${locale}`)
    const requested = await signInRequest({ email, callbackURL: `/${locale}/compte` })
    assert.equal(requested.status, 200)
    assert.match(present(requested.headers.get('cache-control')), /no-store/)
    const mail = await lastMail(email)
    assert.equal(mail.locale, locale)
    assert.match(mail.subject, subject)
    assert.ok(mail.text.includes(mail.url))
    const link = new URL(mail.url)
    assert.equal(link.origin, origin)
    assert.equal(link.pathname, '/api/auth/magic-link/verify')
    assert.equal(link.searchParams.get('errorCallbackURL'), `/${locale}/compte/connexion`)
    const opened = await open(mail.url)
    assert.equal(opened.status, 302)
    assert.equal(
      new URL(present(opened.headers.get('location')), origin).pathname,
      `/${locale}/compte`,
    )
    assert.match(present(opened.headers.get('cache-control')), /no-store/)
    const cookie = present(sessionCookie(opened))
    assert.equal(await sessionEmail(cookie), email)
    // The same session is the visitor's `customers` account in Payload.
    const me = await fetch(`${origin}/api/customers/me`, {
      headers: { Cookie: cookie, 'Sec-Fetch-Site': 'same-origin' },
    })
    const body: unknown = await me.json()
    assert.equal(z.object({ user: z.object({ email: z.string() }) }).parse(body).user.email, email)
  }

  // a site that closes the link (CPT-097) answers no link request and sends nothing
  if (!linkOpen) {
    const email = unique('no-link')
    const before = (await mails()).length
    const asked = await signInRequest({ email, callbackURL: '/fr/compte' })
    assert.equal(asked.status, 404, 'the link route is closed')
    assert.equal((await mails()).length, before, 'no email for a closed way')
  }

  // account deletion asks for an email confirmation, then deletes and lands on compte/supprime
  for (const [locale, subject] of [
    ['fr', /suppression/i],
    ['en', /delet/i],
  ] as const) {
    const email = unique(`leaving-${locale}`)
    const cookie = await signIn(email)
    const asked = await fetch(`${origin}/api/auth/delete-user`, {
      method: 'POST',
      headers: {
        Origin: origin,
        Cookie: cookie,
        'Content-Type': 'application/json',
        'x-real-ip': address(),
      },
      // The page of the request gives the language; the link always ends on compte/supprime.
      body: JSON.stringify({ callbackURL: `/${locale}/compte` }),
    })
    assert.equal(asked.status, 200)
    assert.match(present(asked.headers.get('cache-control')), /no-store/)
    assert.equal(await sessionEmail(cookie), email, 'nothing is deleted before the link')
    const mail = await lastMail(email)
    assert.equal(mail.locale, locale)
    assert.match(mail.subject, subject)
    assert.match(mail.text, /24/)
    assert.ok(mail.text.includes(mail.url))
    const link = new URL(mail.url)
    assert.equal(link.origin, origin)
    assert.equal(link.pathname, '/api/auth/delete-user/callback')
    assert.equal(link.searchParams.get('callbackURL'), `/${locale}/compte/supprime`)
    // Without the visitor's session the link deletes nothing, and says so on a page, not in JSON.
    const elsewhere = await open(mail.url)
    assert.equal(elsewhere.status, 302)
    assert.equal(
      present(elsewhere.headers.get('location')),
      `/${locale}/compte?error=deletion_link`,
    )
    assert.match(present(elsewhere.headers.get('cache-control')), /no-store/)
    assert.equal(await sessionEmail(cookie), email)
    const explained = await open(new URL(`/${locale}/compte?error=deletion_link`, origin).href)
    assert.equal(
      present(explained.headers.get('location')),
      `/${locale}/compte/connexion?error=deletion_link`,
      'not signed in here: the sign-in page explains the link',
    )
    const confirmed = await open(mail.url, cookie)
    assert.equal(confirmed.status, 302)
    assert.equal(
      new URL(present(confirmed.headers.get('location')), origin).pathname,
      `/${locale}/compte/supprime`,
    )
    assert.match(present(confirmed.headers.get('cache-control')), /no-store/)
    assert.equal(await sessionEmail(cookie), undefined)
    // The same link again (used up, the visitor still holding the old cookie): a page again.
    const again = await open(mail.url, cookie)
    assert.equal(again.status, 302)
    assert.equal(present(again.headers.get('location')), `/${locale}/compte?error=deletion_link`)
    const me = await fetch(`${origin}/api/customers/me`, {
      headers: { Cookie: cookie, 'Sec-Fetch-Site': 'same-origin' },
    })
    z.object({ user: z.null() }).parse(await me.json())
    const left = await client.query(
      `SELECT 1 FROM auth."user" WHERE email = $1
       UNION ALL SELECT 1 FROM customers WHERE email = $1`,
      [email],
    )
    assert.equal(left.rowCount, 0, 'nothing is left of the account')
  }

  // my account needs a session; the sign-in page sends a signed-in visitor to their account
  {
    const page = await open(`${origin}/fr/compte`)
    assert.equal(page.status, 307)
    assert.equal(present(page.headers.get('location')), '/fr/compte/connexion')
    const signInPage = await open(`${origin}/en/compte/connexion?error=INVALID_TOKEN`)
    assert.equal(signInPage.status, 200)
    const html = await signInPage.text()
    if (linkOpen) assert.match(html, /This sign-in link no longer works/)
    assert.match(html, /<meta name="robots" content="noindex, nofollow"/)
    const email = unique('pages')
    const cookie = await signIn(email)
    const signedIn = await open(`${origin}/en/compte/connexion`, cookie)
    assert.equal(signedIn.status, 307)
    assert.equal(present(signedIn.headers.get('location')), '/en/compte')
    const account = await open(`${origin}/en/compte`, cookie)
    assert.equal(account.status, 200)
    assert.ok((await account.text()).includes(email))
  }

  // a used or expired link opens no session
  if (linkOpen) {
    const email = unique('twice')
    assert.equal((await signInRequest({ email, callbackURL: '/fr/compte' })).status, 200)
    const mail = await lastMail(email)
    const first = await open(mail.url)
    assert.ok(sessionCookie(first))
    const again = await open(mail.url)
    assert.equal(again.status, 302)
    const target = new URL(present(again.headers.get('location')), origin)
    assert.equal(target.pathname, '/fr/compte/connexion')
    assert.equal(target.searchParams.get('error'), 'INVALID_TOKEN')
    assert.equal(sessionCookie(again), undefined)

    const late = unique('late')
    assert.equal((await signInRequest({ email: late, callbackURL: '/en/compte' })).status, 200)
    const expiring = await lastMail(late)
    // Stored hashed (Better Auth's SHA-256, base64url): a database read gives no usable link.
    const plain = await client.query('SELECT 1 FROM auth.verification WHERE identifier LIKE $1', [
      `%${expiring.token}%`,
    ])
    assert.equal(plain.rowCount, 0, 'the sign-in token is not stored in clear')
    const hashed = createHash('sha256').update(expiring.token).digest('base64url')
    const updated = await client.query(
      `UPDATE auth.verification SET "expiresAt" = now() - interval '1 second'
       WHERE identifier = $1`,
      [`magic-link:${hashed}`],
    )
    assert.equal(updated.rowCount, 1)
    const expired = await open(expiring.url)
    assert.equal(expired.status, 302)
    const expiredTarget = new URL(present(expired.headers.get('location')), origin)
    assert.equal(expiredTarget.pathname, '/en/compte/connexion')
    assert.equal(expiredTarget.searchParams.get('error'), 'INVALID_TOKEN')
    assert.equal(sessionCookie(expired), undefined)
    const users = await client.query('SELECT 1 FROM auth."user" WHERE email = $1', [late])
    assert.equal(users.rowCount, 0, 'an expired link creates no account')
  }

  // sign-in request answers the same for known and unknown emails
  if (linkOpen) {
    const known = unique('known')
    await signInRequest({ email: known, callbackURL: '/fr/compte' })
    assert.ok(sessionCookie(await open((await lastMail(known)).url)), 'known account created')
    const answers = []
    for (const email of [known, unique('unknown')]) {
      const response = await signInRequest({ email, callbackURL: '/fr/compte' })
      answers.push({ status: response.status, body: await response.text() })
      await lastMail(email)
    }
    assert.deepEqual(answers[0], answers[1])
    assert.equal(answers[0]?.status, 200)
  }

  // the handler keeps the starter's body limit, on every sign-in route
  {
    const response = await fetch(`${origin}/api/auth/email-otp/send-verification-otp`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'x-real-ip': address() },
      body: JSON.stringify({ email: unique('big'), type: 'sign-in', name: 'x'.repeat(5000) }),
    })
    assert.equal(response.status, 413)
    assert.match(present(response.headers.get('cache-control')), /no-store/)
  }

  // during maintenance signing in stays open when the site opens it (site.config.json
  // `maintenance.openPaths`: /api/auth and /compte, the starter's): an app or a buyer signs in as
  // usual, and the account pages show themselves. A site kept closed opens neither: skipped there.
  if (openPath('/api/auth/email-otp/send-verification-otp') && openPath('/fr/compte/connexion')) {
    const email = unique('maintenance')
    assert.equal((await askCode(email)).status, 200)
    const code = present((await mails()).filter((m) => m.to === email && m.code).at(-1)?.code)
    await maintenance(true)
    try {
      const other = unique('open')
      assert.equal((await sendRequest(other)).status, 200, 'asking to sign in during maintenance')
      const typed = await fetch(`${origin}/api/auth/sign-in/email-otp`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json', 'x-real-ip': address() },
        body: JSON.stringify({ email, otp: code }),
      })
      assert.equal(typed.status, 200)
      assert.equal(
        await sessionEmail(present(sessionCookie(typed))),
        email,
        'the code signs in during maintenance',
      )
      // Without a session, the account sends to its sign-in page, as when the site is open.
      const account = await open(`${origin}/en/compte`)
      assert.equal(account.status, 307)
      assert.match(present(account.headers.get('location')), /\/en\/compte\/connexion/)
      for (const path of ['/fr/compte/connexion', '/en/compte/supprime']) {
        const page = await open(`${origin}${path}`)
        assert.equal(page.status, 200, path)
        assert.doesNotMatch(
          await page.text(),
          /Le site ouvre très bientôt\.|The website opens very soon\./,
          path,
        )
      }
    } finally {
      await maintenance(false)
    }
  }

  // a sign-in request is JSON only: a form-encoded one (which the field filter would not read)
  // is refused before Better Auth, and sends nothing
  if (linkOpen) {
    const email = unique('form')
    const before = (await readFile(mailbox, 'utf8')).split('\n').filter(Boolean).length
    for (const [type, body] of [
      ['application/x-www-form-urlencoded', new URLSearchParams({ email, name: 'Mallory' })],
      ['text/plain', JSON.stringify({ email, name: 'Mallory' })],
    ] as const) {
      const response = await fetch(`${origin}/api/auth/sign-in/magic-link`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': type, 'x-real-ip': address() },
        body: body.toString(),
      })
      assert.equal(response.status, 415, type)
      assert.match(present(response.headers.get('cache-control')), /no-store/)
    }
    const after = (await readFile(mailbox, 'utf8')).split('\n').filter(Boolean).length
    assert.equal(after, before, 'no email for a non-JSON request')
    const charset = await fetch(`${origin}/api/auth/sign-in/magic-link`, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json; charset=utf-8',
        'x-real-ip': address(),
      },
      body: JSON.stringify({ email, callbackURL: '/fr/compte' }),
    })
    assert.equal(charset.status, 200, 'JSON with a charset is accepted')
  }

  // a sign-in request cannot name the account of the address it targets
  if (linkOpen) {
    const email = unique('named')
    const requested = await signInRequest({ email, callbackURL: '/fr/compte', name: 'Mallory' })
    assert.equal(requested.status, 200)
    assert.ok(sessionCookie(await open((await lastMail(email)).url)))
    const named = await client.query<{ name: string }>(
      'SELECT name FROM auth."user" WHERE email = $1',
      [email],
    )
    assert.equal(named.rows[0]?.name, '')
  }

  // a sign-in code: 6 digits by email, no link, opens a session; a wrong one does not
  {
    const codeRequest = (email: string, headers: Record<string, string> = { Origin: origin }) =>
      fetch(`${origin}/api/auth/email-otp/send-verification-otp`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json', 'x-real-ip': address() },
        body: JSON.stringify({ email, type: 'sign-in' }),
      })
    const codeSignIn = (
      email: string,
      otp: string,
      headers: Record<string, string> = { Origin: origin },
    ) =>
      fetch(`${origin}/api/auth/sign-in/email-otp`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json', 'x-real-ip': address() },
        body: JSON.stringify({ email, otp }),
      })
    const lastCode = async (to: string) =>
      present(
        (await mails()).filter((entry) => entry.to === to && entry.kind === 'signInCode').at(-1),
      )

    const email = unique('code')
    const asked = await codeRequest(email)
    assert.equal(asked.status, 200)
    const mail = await lastCode(email)
    assert.match(present(mail.code), /^\d{6}$/)
    assert.ok(mail.text.includes(present(mail.code)))
    assert.doesNotMatch(mail.text, /https?:\/\//)
    const signedIn = await codeSignIn(email, present(mail.code))
    assert.equal(signedIn.status, 200)
    assert.equal(await sessionEmail(present(sessionCookie(signedIn))), email)
    // A code works once.
    assert.notEqual((await codeSignIn(email, present(mail.code))).status, 200)

    // Three wrong codes use up the code: the right one no longer opens anything.
    const tried = unique('code-tries')
    await codeRequest(tried)
    const right = present((await lastCode(tried)).code)
    const wrong = right === '000000' ? '111111' : '000000'
    for (let attempt = 0; attempt < 3; attempt++)
      assert.notEqual((await codeSignIn(tried, wrong)).status, 200)
    const afterTries = await codeSignIn(tried, right)
    assert.notEqual(afterTries.status, 200)
    assert.equal(sessionCookie(afterTries), undefined)

    // After 10 minutes the code is refused.
    const late = unique('code-late')
    await codeRequest(late)
    const lateCode = present((await lastCode(late)).code)
    await client.query(
      `UPDATE auth.verification SET "expiresAt" = now() - interval '1 minute' WHERE identifier = $1`,
      [`sign-in-otp-${late}`],
    )
    assert.notEqual((await codeSignIn(late, lateCode)).status, 200)

    // An unknown address gets the same answer as a known one (and its own code by email).
    const unknown = await codeRequest(unique('code-unknown'))
    assert.equal(unknown.status, asked.status)

    // Without a mobile scheme in site.config.json, an app origin is not trusted.
    const appOnly = await codeRequest(unique('code-app'), { Origin: 'monapp://' })
    assert.equal(appOnly.status, 403)

    // Per address (M2): a 6th code within the hour is refused, each request from its own IP, and
    // no 6th email leaves; a link counts too where the site opens it, whatever the case.
    const flooded = unique('code-flood')
    const floodStatuses = []
    for (let send = 0; send < 4; send++) floodStatuses.push((await codeRequest(flooded)).status)
    floodStatuses.push((await sendRequest(flooded.toUpperCase())).status)
    const sixth = await codeRequest(flooded)
    floodStatuses.push(sixth.status)
    assert.deepEqual(floodStatuses, [200, 200, 200, 200, 200, 429])
    assert.equal((await mails()).filter((entry) => entry.to.toLowerCase() === flooded).length, 5)
    // After 10 wrong codes, from as many IPs, the right code is refused for an hour.
    const guessed = unique('code-guess')
    await codeRequest(guessed)
    const firstCode = present((await lastCode(guessed)).code)
    const guess = firstCode === '000000' ? '111111' : '000000'
    for (let attempt = 0; attempt < 10; attempt++)
      assert.notEqual((await codeSignIn(guessed, guess)).status, 200)
    assert.equal((await codeRequest(guessed)).status, 200)
    const blocked = await codeSignIn(guessed, present((await lastCode(guessed)).code))
    assert.equal(blocked.status, 429)
    assert.equal(sessionCookie(blocked), undefined)
  }

  // a whole venue behind one address (CPT-031): each person gets their link, past 300 an hour
  // from that address the next one waits, and another address is not affected
  {
    const ip = address()
    const statuses = []
    for (let person = 0; person < 6; person++)
      statuses.push((await sendRequest(unique(`venue-${String(person)}`), ip)).status)
    assert.deepEqual(statuses, [200, 200, 200, 200, 200, 200])
    const spent = await client.query('UPDATE auth."rateLimit" SET count = $2 WHERE key = $1', [
      networkLimitKeys(ip).send,
      NETWORK_LIMITS.sendsPerWindow,
    ])
    assert.equal(spent.rowCount, 1, 'the address has its own counter')
    const late = await sendRequest(unique('venue-late'), ip)
    assert.equal(late.status, 429)
    assert.equal((await sendRequest(unique('other'))).status, 200)
  }

  // simulated mode logs no link: no token reached the server output
  {
    const output = await readFile(serverLog, 'utf8')
    assert.ok(tokens.length >= (linkOpen ? 6 : 0))
    for (const token of tokens) assert.ok(!output.includes(token), 'a sign-in token was logged')
    assert.ok(!output.includes('/magic-link/verify?'), 'a sign-in link was logged')
    assert.ok(!output.includes('/delete-user/callback?'), 'a deletion link was logged')
  }
  console.log(
    'Comptes HTTP : lien magique, lien usagé ou expiré, réponse uniforme, limite, suppression.',
  )
} finally {
  await client.end()
}
