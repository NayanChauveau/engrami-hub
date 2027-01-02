import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { test } from 'node:test'
import { reviewAccountOn } from '../src/modules/accounts/review-account-switch'
import type { AuthStrategy } from 'payload'
import { present } from './support/present'
import { resolveAuthSecret } from '../src/modules/accounts/adapters/better-auth/secret'
import {
  authStanding,
  authUserEmail,
  authUserRecord,
  authUsersById,
  authLastSessionUses,
  authSignInByCode,
  demoDeletionToken,
  findOrCreateAuthUser,
  authRateLimit,
  getAuthOptions,
  isWebLinkTarget,
  placeholderSenders,
  primeReviewCode,
  sendMagicLinkPlaceholder,
  signInCodeSender,
  storedCodeHash,
} from '../src/modules/accounts/adapters/better-auth/auth'
import {
  REAL_MONEY_REFUSAL,
  isLivePaymentsExtension,
  isReviewAddress,
  realMoneyTaken,
  reviewCodeAccepted,
  reviewCodeExpiry,
  type ReviewAccountSettings,
} from '../src/modules/accounts/application/review-account'
import {
  drawReviewCode,
  reviewCodeDigest,
  reviewCodeMatches,
} from '../src/modules/accounts/review-account'
import {
  accountEmails,
  renderDeletionEmail,
  renderSignInCodeEmail,
  renderSignInEmail,
  testMailboxFile,
} from '../src/modules/accounts/adapters/email/account-emails'
import {
  callbackLocale,
  requestLocale,
  requestSignInLink,
  type AccountEmails,
  type AccountLinkMessage,
} from '../src/modules/accounts/application/sign-in-link'
import {
  ORPHAN_MIN_AGE_MS,
  deleteAccount,
  requestDeletionLink,
  sweepOrphanCustomers,
  visitorDeletion,
  type AccountRecords,
  type DeletionReport,
} from '../src/modules/accounts/application/delete-account'
import { betterAuthStrategy } from '../src/modules/accounts/adapters/payload/strategy'
import { authBaseURL } from '../src/modules/accounts/server'
import {
  ACCOUNT_NAME_MAX_LENGTH,
  EMAIL_LIMITED_PATHS,
  EMAIL_LIMITS,
  NETWORK_LIMITS,
  bodyEmail,
  emailLimitKeys,
  emailLimitedPath,
  invalidAccountName,
  networkLimitKeys,
} from '../src/modules/accounts/adapters/better-auth/email-limits'
import { failedDeletionLink } from '../src/modules/accounts/adapters/http/deletion-link'
import { devOrigin } from '../src/core/site'

void test('better-auth is pinned to an exact 1.7.x version', () => {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as {
    dependencies: Record<string, string>
  }
  assert.match(manifest.dependencies['better-auth'] ?? '', /^1\.7\.\d+$/)
})

void test('BETTER_AUTH_SECRET: 32 characters at least, required in production only', () => {
  const secret = 'k'.repeat(32)
  assert.equal(resolveAuthSecret({ NODE_ENV: 'production', BETTER_AUTH_SECRET: secret }), secret)
  assert.equal(resolveAuthSecret({ NODE_ENV: 'development', BETTER_AUTH_SECRET: secret }), secret)
  assert.throws(() => resolveAuthSecret({ NODE_ENV: 'production' }), /BETTER_AUTH_SECRET/)
  assert.throws(
    () => resolveAuthSecret({ NODE_ENV: 'production', BETTER_AUTH_SECRET: 'k'.repeat(31) }),
    /BETTER_AUTH_SECRET/,
  )
  assert.throws(
    () => resolveAuthSecret({ NODE_ENV: 'development', BETTER_AUTH_SECRET: 'short' }),
    /BETTER_AUTH_SECRET/,
  )
  assert.equal(resolveAuthSecret({ NODE_ENV: 'development' }), undefined)
  assert.equal(resolveAuthSecret({ NODE_ENV: 'test', BETTER_AUTH_SECRET: '' }), undefined)
})

void test('the placeholder magic link sender refuses and never writes the link', (t) => {
  const written: string[] = []
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const)
    t.mock.method(console, method, (...args: unknown[]) => void written.push(String(args)))
  assert.throws(() =>
    sendMagicLinkPlaceholder({
      email: 'a@b.test',
      url: 'https://x.test/secret-link',
      token: 't',
    }),
  )
  assert.ok(!written.join('\n').includes('secret-link'))
})

void test('the rate limiter is on in production only, stored in the database', () => {
  const { customRules, ...production } = authRateLimit({ NODE_ENV: 'production' })
  assert.deepEqual(production, { enabled: true, storage: 'database' })
  for (const NODE_ENV of ['development', 'test', undefined] as const) {
    const { enabled, storage } = authRateLimit({ NODE_ENV })
    assert.deepEqual({ enabled, storage }, { enabled: false, storage: 'database' })
  }
  assert.ok(Object.keys(customRules).length > 0)
})

void test('CPT-031: the code and link paths are counted per network address and per email, not by Better Auth', () => {
  const { customRules } = authRateLimit({ NODE_ENV: 'production' })
  // Besides these, the start of a sign-in with a provider (tests/accounts.google.test.ts) and the
  // link opened from the email have their own rule.
  assert.deepEqual(
    Object.keys(customRules).sort(),
    [...EMAIL_LIMITED_PATHS, '/sign-in/social', '/magic-link/verify'].sort(),
  )
  // A link opened sends nothing and its token cannot be guessed: one a second per network
  // address, where the link plugin's own 5 a minute would stop a venue behind one wifi.
  assert.deepEqual(customRules['/magic-link/verify'], { window: 60, max: 60 })
  for (const path of EMAIL_LIMITED_PATHS) {
    assert.equal(customRules[path], false, path)
    assert.ok(emailLimitedPath(path), path)
  }
  // A hundred people behind one wifi who each ask again twice; an email keeps its own limits.
  assert.deepEqual(NETWORK_LIMITS, {
    sendsPerWindow: 300,
    checksPerWindow: 600,
    windowMs: 60 * 60 * 1000,
  })
  assert.deepEqual(EMAIL_LIMITS, {
    sendsPerWindow: 5,
    failuresBeforeBlock: 10,
    windowMs: 60 * 60 * 1000,
  })
  // Hashed like an email: the limit table holds no network address.
  const keys = networkLimitKeys('203.0.113.7')
  assert.ok(!JSON.stringify(keys).includes('203.0.113.7'))
  assert.notEqual(keys.send, keys.verify)
})

const signInSettings = {
  locales: ['fr', 'en'],
  defaultLocale: 'fr',
  signInPath: (locale: string) => `/${locale}/compte/connexion`,
}
const verifyLink = (query: Record<string, string>) => {
  const url = new URL('http://127.0.0.1:3201/api/auth/magic-link/verify')
  for (const [key, value] of Object.entries({ token: 'secret-token', ...query }))
    url.searchParams.set(key, value)
  return url.toString()
}

void test('the email language follows the callback URL, the site default otherwise', () => {
  assert.equal(callbackLocale('/en/compte', signInSettings), 'en')
  assert.equal(callbackLocale('http://127.0.0.1:3201/fr/compte', signInSettings), 'fr')
  for (const callback of [null, '/', '/de/compte', 'not a url ::', '/english'])
    assert.equal(callbackLocale(callback, signInSettings), 'fr', String(callback))
})

void test('a sign-in link sends one email whose used or expired link lands on sign-in', async () => {
  const sent: AccountLinkMessage[] = []
  const emails: AccountEmails = {
    sendSignInLink: async (message) => void sent.push(message),
    sendSignInCode: () => Promise.reject(new Error('not this email')),
    sendPasskeyCode: () => Promise.reject(new Error('not this email')),
    sendDeletionLink: () => Promise.reject(new Error('not this email')),
  }
  await requestSignInLink(
    { email: 'a@b.test', url: verifyLink({ callbackURL: '/en/compte' }) },
    emails,
    signInSettings,
  )
  assert.equal(sent.length, 1)
  const message = present(sent[0])
  assert.equal(message.to, 'a@b.test')
  assert.equal(message.locale, 'en')
  const link = new URL(message.url)
  assert.equal(link.searchParams.get('token'), 'secret-token')
  assert.equal(link.searchParams.get('callbackURL'), '/en/compte')
  assert.equal(link.searchParams.get('errorCallbackURL'), '/en/compte/connexion')
  // A caller's own error page is kept (Better Auth checks its origin when the link is opened).
  await requestSignInLink(
    { email: 'a@b.test', url: verifyLink({ callbackURL: '/', errorCallbackURL: '/fr/x' }) },
    emails,
    signInSettings,
  )
  const second = present(sent[1])
  assert.equal(second.locale, 'fr')
  assert.equal(new URL(second.url).searchParams.get('errorCallbackURL'), '/fr/x')
})

void test('the sign-in email is written in the visitor language with the link', () => {
  const url = verifyLink({ callbackURL: '/fr/compte' })
  const fr = renderSignInEmail({ to: 'a@b.test', locale: 'fr', url }, 'Mon site')
  assert.match(fr.subject, /Mon site/)
  assert.match(fr.text, /15 minutes/)
  assert.ok(fr.text.includes(url))
  assert.ok(fr.html.includes(url.replace(/&/g, '&amp;')))
  assert.match(fr.html, /<html lang="fr">/)
  const en = renderSignInEmail({ to: 'a@b.test', locale: 'en', url }, 'Mon site')
  assert.notEqual(en.subject, fr.subject)
  assert.match(en.text, /15 minutes/)
  assert.match(en.html, /<html lang="en">/)
  // Any other language falls back to French, the starter's first language.
  assert.equal(renderSignInEmail({ to: 'a', locale: 'de', url }, 'Mon site').subject, fr.subject)
})

const deletionSettings = {
  locales: ['fr', 'en'],
  defaultLocale: 'fr',
  deletedPath: (locale: string) => `/${locale}/compte/supprime`,
}
const deletionLink = (callbackURL: string) =>
  `http://127.0.0.1:3201/api/auth/delete-user/callback?token=secret-token&callbackURL=${encodeURIComponent(callbackURL)}`

void test('a deletion request sends one email whose link ends on compte/supprime', async () => {
  const sent: AccountLinkMessage[] = []
  const emails: AccountEmails = {
    sendSignInLink: () => Promise.reject(new Error('not this email')),
    sendSignInCode: () => Promise.reject(new Error('not this email')),
    sendPasskeyCode: () => Promise.reject(new Error('not this email')),
    sendDeletionLink: async (message) => void sent.push(message),
  }
  for (const [callback, locale] of [
    ['/en/compte', 'en'],
    ['/fr/compte/supprime', 'fr'],
    ['/', 'fr'],
    ['https://attacker.test/en/x', 'en'],
  ] as const) {
    await requestDeletionLink(
      { email: 'a@b.test', url: deletionLink(callback) },
      emails,
      deletionSettings,
    )
    const message = present(sent.at(-1))
    assert.equal(message.to, 'a@b.test')
    assert.equal(message.locale, locale, callback)
    const link = new URL(message.url)
    assert.equal(link.pathname, '/api/auth/delete-user/callback')
    assert.equal(link.searchParams.get('token'), 'secret-token')
    // Whatever the page asked for, the link lands on the site's own deleted page.
    assert.equal(link.searchParams.get('callbackURL'), `/${locale}/compte/supprime`, callback)
  }
  assert.equal(sent.length, 4)
})

void test('the deletion email is written in the visitor language with the link', () => {
  const url = deletionLink('/fr/compte/supprime')
  const fr = renderDeletionEmail({ to: 'a@b.test', locale: 'fr', url }, 'Mon site')
  assert.match(fr.subject, /Mon site/)
  assert.match(fr.text, /24 heures/)
  assert.ok(fr.text.includes(url))
  assert.ok(fr.html.includes(url.replace(/&/g, '&amp;')))
  assert.match(fr.html, /<html lang="fr">/)
  const en = renderDeletionEmail({ to: 'a@b.test', locale: 'en', url }, 'Mon site')
  assert.notEqual(en.subject, fr.subject)
  assert.match(en.text, /24 hours/)
  assert.match(en.html, /<html lang="en">/)
  assert.notEqual(fr.subject, renderSignInEmail({ to: 'a', locale: 'fr', url }, 'Mon site').subject)
})

/** In-memory records: who is left on each side, when each customer was created, and the calls. */
function memoryRecords(authUsers: Set<string>, customers: Map<string, Date>) {
  const calls: string[] = []
  // Document ids in creation order, as Payload's serial ids.
  const ids = new Map([...customers.keys()].map((id, index) => [id, index + 1]))
  const pages: number[] = []
  const records: AccountRecords = {
    removeAuthUser: async (id) => {
      calls.push(`auth:${id}`)
      authUsers.delete(id)
    },
    removeCustomer: async (id) => {
      calls.push(`customer:${id}`)
      customers.delete(id)
    },
    customersCreatedBefore: async (cutoff, { after, limit }) => {
      pages.push(limit)
      return [...customers]
        .filter(([, createdAt]) => createdAt < cutoff)
        .map(([authUserId]) => ({ id: present(ids.get(authUserId)), authUserId }))
        .filter(({ id }) => after === null || id > after)
        .sort((a, b) => a.id - b.id)
        .slice(0, limit)
    },
    existingAuthUsers: async (wanted) => new Set(wanted.filter((id) => authUsers.has(id))),
  }
  return { records, calls, pages }
}
const now = new Date('2026-11-25T12:00:00Z')
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000)
const failingOn = (records: AccountRecords, target: string): AccountRecords => ({
  ...records,
  removeCustomer: (id) =>
    id === target ? Promise.reject(new Error('database unavailable')) : records.removeCustomer(id),
})

void test('deleting an account removes the customer, the user, then any recreated customer', async () => {
  const authUsers = new Set(['u1', 'u2'])
  const customers = new Map([
    ['u1', hoursAgo(1)],
    ['u2', hoursAgo(1)],
  ])
  const { records, calls } = memoryRecords(authUsers, customers)
  await deleteAccount('u1', records)
  assert.deepEqual(calls, ['customer:u1', 'auth:u1', 'customer:u1'])
  assert.deepEqual([...authUsers, ...customers.keys()], ['u2', 'u2'])
  // Idempotent: a second run finds nothing and fails on nothing.
  await deleteAccount('u1', records)
  assert.deepEqual([...authUsers, ...customers.keys()], ['u2', 'u2'])
})

void test('a failed visitor deletion names the Better Auth id, never the address, and fails', async () => {
  const reports: Parameters<DeletionReport>[0][] = []
  const { records } = memoryRecords(new Set(['u1']), new Map([['u1', hoursAgo(1)]]))
  const deletion = visitorDeletion(failingOn(records, 'u1'), (event) => void reports.push(event))
  const account = { authUserId: 'u1', email: 'camille@exemple.fr' }
  await assert.rejects(deletion.beforeUserDeleted(account), /database unavailable/)
  await assert.rejects(deletion.afterUserDeleted(account), /database unavailable/)
  assert.deepEqual(
    reports.map((event) => [event.step, event.authUserId]),
    [
      ['before-user-deleted', 'u1'],
      ['after-user-deleted', 'u1'],
    ],
  )
})

void test('the sweep removes old orphans only, and keeps going past a failure', async () => {
  const authUsers = new Set(['valid'])
  const customers = new Map([
    ['valid', hoursAgo(5)],
    ['orphan', hoursAgo(5)],
    ['broken', hoursAgo(5)],
    // A deletion or a sign-in under way: too young to be judged.
    ['fresh', new Date(now.getTime() - 60_000)],
  ])
  const { records } = memoryRecords(authUsers, customers)
  const reports: Parameters<DeletionReport>[0][] = []
  await assert.rejects(
    sweepOrphanCustomers(failingOn(records, 'broken'), (e) => void reports.push(e), now),
    /1 orphan/,
  )
  assert.deepEqual([...customers.keys()].sort(), ['broken', 'fresh', 'valid'])
  assert.equal(reports[0]?.authUserId, 'broken')
  // Idempotent, and finished by the next run.
  assert.deepEqual(await sweepOrphanCustomers(records, () => undefined, now), { removed: 1 })
  assert.deepEqual(await sweepOrphanCustomers(records, () => undefined, now), { removed: 0 })
  assert.deepEqual([...customers.keys()].sort(), ['fresh', 'valid'])
  assert.ok(ORPHAN_MIN_AGE_MS >= 5 * 60_000)
})

void test('the sweep reads the candidates page by page, never all at once', async () => {
  const authUsers = new Set(['v1', 'v2'])
  const customers = new Map(
    ['o1', 'v1', 'o2', 'o3', 'v2', 'o4', 'o5'].map((id) => [id, hoursAgo(5)] as const),
  )
  const { records, pages } = memoryRecords(authUsers, customers)
  assert.deepEqual(await sweepOrphanCustomers(records, () => undefined, now, 2), { removed: 5 })
  assert.deepEqual([...customers.keys()].sort(), ['v1', 'v2'])
  assert.ok(pages.length >= 4 && pages.every((limit) => limit === 2), String(pages))
})

void test('the test mailbox is ignored in production', () => {
  const file = '/tmp/mailbox.jsonl'
  assert.equal(testMailboxFile({ NODE_ENV: 'test', ACCOUNTS_TEST_MAILBOX: file }), file)
  assert.equal(testMailboxFile({ NODE_ENV: 'development', ACCOUNTS_TEST_MAILBOX: file }), file)
  assert.equal(testMailboxFile({ NODE_ENV: 'test' }), undefined)
  assert.equal(testMailboxFile({ NODE_ENV: 'production', ACCOUNTS_TEST_MAILBOX: file }), undefined)
  // Only tests/run.mjs opens it for its own local production server, never on a public address.
  const local = {
    NODE_ENV: 'production',
    ACCOUNTS_TEST_MAILBOX: file,
    ACCOUNTS_TEST_MAILBOX_LOCAL_PRODUCTION: 'true',
  }
  assert.equal(testMailboxFile({ ...local, APP_URL: 'http://127.0.0.1:41234' }), file)
  assert.equal(testMailboxFile({ ...local, APP_URL: 'https://www.example.com' }), undefined)
  assert.equal(testMailboxFile({ ...local, APP_URL: undefined }), undefined)
})

void test('simulated mode logs no link and sends nothing', async (t) => {
  const written: string[] = []
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const)
    t.mock.method(console, method, (...args: unknown[]) => void written.push(String(args)))
  const emails = accountEmails({
    environment: { NODE_ENV: 'production', EMAIL_MODE: 'simulated', SMTP_URL: 'smtp://x.test' },
    log: (line) => void written.push(line),
  })
  const url = verifyLink({ callbackURL: '/fr/compte' })
  await emails.sendSignInLink({ to: 'visitor@b.test', locale: 'fr', url })
  await emails.sendDeletionLink({ to: 'visitor@b.test', locale: 'en', url: deletionLink('/en') })
  assert.ok(written.length > 1, 'a simulated email still leaves a trace')
  assert.ok(!written.join('\n').includes('secret-token'))
  assert.ok(!written.join('\n').includes('visitor@b.test'))
})

void test('the Better Auth bridge imports nothing from the rest of the starter', async () => {
  const allowed = /^(\.{1,2}\/|payload$|better-auth(\/|$)|@better-auth\/[a-z-]+$|kysely$|pg$|node:)/
  for (const folder of ['better-auth', 'payload']) {
    const directory = `src/modules/accounts/adapters/${folder}`
    for (const file of await readdir(directory)) {
      const source = readFileSync(`${directory}/${file}`, 'utf8')
      for (const [, specifier] of source.matchAll(/from\s+'([^']+)'/g)) {
        assert.match(present(specifier), allowed, `${directory}/${file}: ${String(specifier)}`)
        if (present(specifier).startsWith('../'))
          assert.match(
            present(specifier),
            /^\.\.\/(better-auth|payload)\//,
            `${file}: ${specifier}`,
          )
      }
    }
  }
})

void test('the visitor strategy defers to a session Payload recognises after it (I1)', async () => {
  const visitorSession = { user: { id: 'auth-1', email: 'visitor@example.test' } }
  const created: unknown[] = []
  const seen: (string | null)[] = []
  const fakePayload = (adminSignedIn: boolean) => {
    const payload = {
      config: { csrf: [] as string[] },
      authStrategies: [] as AuthStrategy[],
      find: () => Promise.resolve({ docs: [] }),
      create: ({ data }: { data: unknown }) => {
        created.push(data)
        return Promise.resolve({ id: 1, ...(data as object) })
      },
    }
    const visitorStrategy = betterAuthStrategy(
      () => ({ api: { getSession: () => Promise.resolve(visitorSession) } }) as never,
    )
    payload.authStrategies = [
      visitorStrategy,
      {
        name: 'local-jwt',
        authenticate: ({ headers }) => {
          seen.push(headers.get('DisableAutologin'))
          return Promise.resolve({
            user: adminSignedIn ? ({ id: 7, collection: 'users' } as never) : null,
          })
        },
      },
    ]
    return { payload, visitorStrategy }
  }
  const run = async (adminSignedIn: boolean) => {
    const { payload, visitorStrategy } = fakePayload(adminSignedIn)
    return visitorStrategy.authenticate({
      headers: new Headers({ cookie: 'customer.session_token=x' }),
      payload: payload as never,
    })
  }
  assert.equal((await run(true)).user, null, 'the administrator session wins')
  assert.equal(created.length, 0, 'no customer created for an administrator')
  assert.equal(present((await run(false)).user).collection, 'customers')
  assert.deepEqual(seen, ['true', 'true'], "Payload's auto-login is never taken for a session")
})

void test("Better Auth's links use the site's origin, the local one in development (M5)", () => {
  assert.equal(
    authBaseURL({ APP_URL: 'https://shop.example', NODE_ENV: 'production' }),
    'https://shop.example',
  )
  // Like Payload's serverURL: never the request's Host header.
  assert.equal(authBaseURL({ NODE_ENV: 'development' }), devOrigin)
  assert.equal(authBaseURL({ NODE_ENV: 'test' }), devOrigin)
  // Production without APP_URL is refused at startup (Payload's configuration); nothing invented.
  assert.equal(authBaseURL({ NODE_ENV: 'production' }), undefined)
})

void test('a deletion link that deleted nothing lands on the account page with its reason (M13)', () => {
  const link = (status: number, setCookie?: string) =>
    failedDeletionLink(
      new Request('https://shop.example/api/auth/delete-user/callback?token=x'),
      new Response('{}', { status, headers: setCookie ? { 'Set-Cookie': setCookie } : {} }),
      '/fr/compte',
    )
  const used = present(link(400, 'customer.session_token=; Max-Age=0; Path=/'))
  assert.equal(used.status, 302)
  assert.equal(used.headers.get('location'), '/fr/compte?error=deletion_link')
  assert.match(present(used.headers.get('cache-control')), /no-store/)
  // Better Auth's cookies are kept (a cleared or refreshed session cookie).
  assert.deepEqual(used.headers.getSetCookie(), ['customer.session_token=; Max-Age=0; Path=/'])
  // The rate limit is not a used or expired link: its own message.
  assert.equal(present(link(429)).headers.get('location'), '/fr/compte?error=too_many')
  // Blocked after the link was opened (CPT-015): the account page lists what to settle.
  assert.equal(present(link(409)).headers.get('location'), '/fr/compte?error=deletion_blocked')
  assert.equal(link(200), undefined)
  assert.equal(
    failedDeletionLink(
      new Request('https://shop.example/api/auth/get-session'),
      new Response('{}', { status: 401 }),
      '/fr/compte',
    ),
    undefined,
  )
})

void test('the sign-in code email shows the 6-digit code, no link, valid 10 minutes', () => {
  const fr = renderSignInCodeEmail({ to: 'a@b.test', locale: 'fr', code: '482913' }, 'Mon site')
  assert.match(fr.subject, /Mon site/)
  assert.ok(fr.text.includes('482913') && fr.html.includes('482913'))
  assert.match(fr.text, /10 minutes/)
  assert.doesNotMatch(fr.text + fr.html, /https?:\/\//)
  assert.match(fr.html, /<html lang="fr">/)
  const en = renderSignInCodeEmail({ to: 'a@b.test', locale: 'en', code: '482913' }, 'Mon site')
  assert.notEqual(en.subject, fr.subject)
  assert.match(en.text, /10 minutes/)
})

void test('only sign-in codes are emailed, with the language the request asked for', async () => {
  const sent: { email: string; otp: string; acceptLanguage: string | null }[] = []
  const send = signInCodeSender({
    ...placeholderSenders,
    sendSignInCode: async (data) => void sent.push(data),
  })
  const app = { headers: new Headers({ 'accept-language': 'en-GB' }) }
  await send({ email: 'a@b.test', otp: '482913', type: 'sign-in' }, app)
  await send({ email: 'a@b.test', otp: '333333', type: 'sign-in' })
  await send({ email: 'a@b.test', otp: '111111', type: 'email-verification' }, app)
  await send({ email: 'a@b.test', otp: '222222', type: 'forget-password' })
  assert.deepEqual(sent, [
    { email: 'a@b.test', otp: '482913', acceptLanguage: 'en-GB' },
    { email: 'a@b.test', otp: '333333', acceptLanguage: null },
  ])
})

void test('CPT-019: the sign-in code is in the request’s language, the site default otherwise', () => {
  assert.equal(requestLocale('en-US,en;q=0.9', signInSettings), 'en')
  assert.equal(requestLocale('fr-FR', signInSettings), 'fr')
  // The best weighted language the site speaks, not merely the first one listed.
  assert.equal(requestLocale('de-DE,fr;q=0.5,en;q=0.8', signInSettings), 'en')
  assert.equal(requestLocale('EN', signInSettings), 'en')
  for (const header of [null, '', '*', 'de-DE', 'en;q=0', 'nonsense;;;'])
    assert.equal(requestLocale(header, signInSettings), 'fr', String(header))
  const email = (header: string | null) =>
    renderSignInCodeEmail(
      { to: 'a@b.test', locale: requestLocale(header, signInSettings), code: '482913' },
      'Mon site',
    )
  assert.equal(email('en-GB,en;q=0.9').subject, 'Your sign-in code for Mon site')
  assert.match(email('en-GB').html, /<html lang="en">/)
  assert.equal(email(null).subject, 'Votre code de connexion à Mon site')
})

void test('a mobile scheme trusts the app origin and adds the Expo plugin; none, neither', () => {
  process.env['DATABASE_URL'] ??= 'postgresql://unused:unused@127.0.0.1:1/unused'
  const ids = (options: { plugins: readonly { id: string }[] }) => options.plugins.map((p) => p.id)
  const web = getAuthOptions(placeholderSenders, 'http://127.0.0.1:3201')
  assert.deepEqual(web.trustedOrigins, ['http://127.0.0.1:3201'])
  assert.ok(ids(web).includes('email-otp') && !ids(web).includes('expo'))
  const app = getAuthOptions(placeholderSenders, 'http://127.0.0.1:3201', {
    mobileScheme: 'monapp',
  })
  assert.deepEqual(app.trustedOrigins, ['http://127.0.0.1:3201', 'monapp://'])
  assert.ok(ids(app).includes('expo'))
})

void test('links sent by email lead to the site only: relative paths or its own origin', () => {
  const site = 'http://127.0.0.1:3201'
  for (const target of [undefined, '/fr/compte', '/', 'http://127.0.0.1:3201/fr/compte'])
    assert.ok(isWebLinkTarget(target, site), String(target))
  for (const target of [
    'monapp://x',
    'monapp:',
    'https://example.com/',
    '//example.com',
    '/\\example.com',
    'javascript:alert(1)',
    42,
  ])
    assert.ok(!isWebLinkTarget(target, site), String(target))
})

void test('the account emails use the site envelope: a button for a link, the code in large type', () => {
  const url = 'https://shop.example.test/api/auth/magic-link/verify?token=t&x=1'
  for (const email of [
    renderSignInEmail({ to: 'a@b.test', locale: 'fr', url }, 'Mon site'),
    renderDeletionEmail({ to: 'a@b.test', locale: 'en', url }, 'Mon site'),
  ]) {
    assert.match(email.html, /<meta name="color-scheme" content="light">/)
    assert.match(
      email.html,
      /<a href="https:\/\/shop\.example\.test\/[^"]+" style="display:block;padding:16px/,
    )
  }
  const code = renderSignInCodeEmail({ to: 'a@b.test', locale: 'fr', code: '482913' }, 'Mon site')
  assert.match(code.html, /<meta name="color-scheme" content="light">/)
  assert.match(code.html, /letter-spacing:8px[^>]*>482913</)
})

void test('codes and links are limited per address: 5 an hour, blocked an hour after 10 wrong codes (M2)', () => {
  assert.deepEqual(EMAIL_LIMITS, {
    sendsPerWindow: 5,
    failuresBeforeBlock: 10,
    windowMs: 3_600_000,
  })
  for (const path of [
    '/email-otp/send-verification-otp',
    '/sign-in/magic-link',
    '/email-otp/request-password-reset',
    '/forget-password/email-otp',
  ])
    assert.equal(emailLimitedPath(path), 'send', path)
  for (const path of [
    '/sign-in/email-otp',
    '/email-otp/check-verification-otp',
    '/email-otp/verify-email',
    '/email-otp/reset-password',
  ])
    assert.equal(emailLimitedPath(path), 'verify', path)
  for (const path of ['/magic-link/verify', '/get-session', '/update-user', '/sign-in/email-otp/x'])
    assert.equal(emailLimitedPath(path), undefined, path)
  // The address is counted as Better Auth stores it.
  assert.equal(bodyEmail({ email: '  Ada@Example.TEST ' }), 'ada@example.test')
  for (const body of [undefined, null, 'ada@example.test', {}, { email: 42 }, { email: '  ' }])
    assert.equal(bodyEmail(body), undefined)
  // Only a hash of the address reaches the limit table, apart from Better Auth's own keys.
  const keys = emailLimitKeys('ada@example.test')
  assert.match(keys.send, /^email-send:[0-9a-f]{64}$/)
  assert.match(keys.failure, /^email-fail:[0-9a-f]{64}$/)
  assert.ok(!JSON.stringify(keys).includes('ada'))
  assert.notEqual(emailLimitKeys('bob@example.test').send, keys.send)
})

void test('an account name is 80 characters at most, without control characters (M2)', () => {
  assert.equal(ACCOUNT_NAME_MAX_LENGTH, 80)
  for (const body of [
    undefined,
    {},
    { email: 'ada@example.test' },
    { name: '' },
    { name: null },
    { name: 'x'.repeat(80) },
    { name: 'é'.repeat(80) },
    { name: 'Ada Lovelace' },
  ])
    assert.equal(invalidAccountName(body), false, JSON.stringify(body))
  for (const body of [
    { name: 'x'.repeat(81) },
    { name: 'Ada\nLovelace' },
    { name: 'Ada\u0000' },
    { name: 'Ada\u007f' },
    { name: 42 },
    { name: ['Ada'] },
  ])
    assert.equal(invalidAccountName(body), true, JSON.stringify(body))
})

// --- Review account (compte de démonstration pour la relecture d'un store) ---

const reviewSecretKey = 'r'.repeat(40)
const reviewNow = new Date('2026-12-10T10:00:00Z')
const reviewSettings = (code: string, overrides: Partial<ReviewAccountSettings> = {}) => ({
  email: 'relecture-x1@example.test',
  codeDigest: reviewCodeDigest(reviewSecretKey, 'relecture-x1@example.test', code),
  expiresAt: new Date(reviewNow.getTime() + 14 * 86_400_000).toISOString(),
  ...overrides,
})
const accepted = (
  settings: ReviewAccountSettings,
  email: string,
  code: string,
  extra: { now?: Date; refused?: boolean } = {},
) =>
  reviewCodeAccepted({
    settings,
    matches: reviewCodeMatches(reviewSecretKey),
    email,
    code,
    now: extra.now ?? reviewNow,
    refused: extra.refused ?? false,
  })

void test('a review code is 6 digits drawn by the server, leading zeros kept', () => {
  assert.equal(
    drawReviewCode(() => 42),
    '000042',
  )
  assert.equal(
    drawReviewCode(() => 999_999),
    '999999',
  )
  const drawn = new Set(Array.from({ length: 50 }, () => drawReviewCode()))
  for (const code of drawn) assert.match(code, /^\d{6}$/)
  assert.ok(drawn.size > 40, 'drawn at random')
})

void test('a review code lasts 1 to 30 whole days', () => {
  for (const days of [0, 31, 1.5, -3, '7', null, undefined])
    assert.equal(typeof reviewCodeExpiry(days, reviewNow), 'string', String(days))
  assert.deepEqual(reviewCodeExpiry(30, reviewNow), new Date('2027-01-09T10:00:00Z'))
  assert.deepEqual(reviewCodeExpiry(1, reviewNow), new Date('2026-12-11T10:00:00Z'))
})

void test('the review code opens the review address only, while active, never with real money', () => {
  const settings = reviewSettings('482913')
  assert.equal(accepted(settings, 'relecture-x1@example.test', '482913'), true)
  // Same address, any case (Better Auth lowercases it).
  assert.equal(accepted(settings, 'Relecture-X1@Example.test', '482913'), true)
  // Wrong digits, or not six digits.
  assert.equal(accepted(settings, 'relecture-x1@example.test', '482914'), false)
  assert.equal(accepted(settings, 'relecture-x1@example.test', '48291'), false)
  assert.equal(accepted(settings, 'relecture-x1@example.test', ' 482913'), false)
  // Another address, with the right code: refused.
  assert.equal(accepted(settings, 'someone@example.test', '482913'), false)
  // Expired (end date reached), or an end date beyond 30 days (written by hand): refused.
  assert.equal(
    accepted(settings, 'relecture-x1@example.test', '482913', {
      now: new Date(reviewNow.getTime() + 14 * 86_400_000),
    }),
    false,
  )
  const tooLong = reviewSettings('482913', {
    expiresAt: new Date(reviewNow.getTime() + 31 * 86_400_000).toISOString(),
  })
  assert.equal(accepted(tooLong, 'relecture-x1@example.test', '482913'), false)
  // Revoked (no digest, no date), or nothing configured.
  assert.equal(
    accepted({ ...settings, codeDigest: null }, 'relecture-x1@example.test', '482913'),
    false,
  )
  assert.equal(
    accepted({ ...settings, expiresAt: null }, 'relecture-x1@example.test', '482913'),
    false,
  )
  assert.equal(accepted({}, 'relecture-x1@example.test', '482913'), false)
  // Real money: refused, whatever the code.
  assert.equal(accepted(settings, 'relecture-x1@example.test', '482913', { refused: true }), false)
  // Another secret (another site, a rotated secret): refused.
  assert.equal(
    reviewCodeAccepted({
      settings,
      matches: reviewCodeMatches('s'.repeat(40)),
      email: 'relecture-x1@example.test',
      code: '482913',
      now: reviewNow,
      refused: false,
    }),
    false,
  )
})

void test('only an HMAC of the review code is kept, bound to its address', () => {
  const digest = reviewCodeDigest(reviewSecretKey, 'relecture-x1@example.test', '482913')
  assert.match(digest, /^[0-9a-f]{64}$/)
  assert.ok(!digest.includes('482913'))
  assert.notEqual(digest, reviewCodeDigest(reviewSecretKey, 'other@example.test', '482913'))
  assert.equal(digest, reviewCodeDigest(reviewSecretKey, ' RELECTURE-x1@example.test ', '482913'))
  assert.equal(
    isReviewAddress({ email: 'relecture-x1@example.test' }, 'Relecture-X1@example.test'),
    true,
  )
  assert.equal(isReviewAddress({ email: null }, ''), false)
})

void test('a payment module that takes real money, or cannot say, closes the review account', () => {
  const env = { NODE_ENV: 'test' } as NodeJS.ProcessEnv
  assert.equal(realMoneyTaken([], env), false)
  assert.equal(realMoneyTaken([{ takesRealMoney: () => false }], env), false)
  assert.equal(realMoneyTaken([{ takesRealMoney: () => true }], env), true)
  assert.equal(
    realMoneyTaken(
      [
        {
          takesRealMoney: () => {
            throw new Error('configuration')
          },
        },
      ],
      env,
    ),
    true,
  )
  assert.equal(isLivePaymentsExtension({ takesRealMoney: () => false }), true)
  assert.equal(isLivePaymentsExtension({ openingRefusal: () => null }), false)
  assert.match(REAL_MONEY_REFUSAL, /argent réel/)
})

void test('the review address gets no email: its code is the one drawn in the administration', async () => {
  const sent: unknown[] = []
  const send = signInCodeSender({
    ...placeholderSenders,
    sendSignInCode: async (data) => void sent.push(data),
    reviewAccount: {
      isReviewAddress: (email) => Promise.resolve(email === 'relecture-x1@example.test'),
      acceptsCode: () => Promise.resolve(false),
    },
  })
  await send({ email: 'relecture-x1@example.test', otp: '123456', type: 'sign-in' })
  await send({ email: 'a@b.test', otp: '654321', type: 'sign-in' })
  assert.deepEqual(sent, [{ email: 'a@b.test', otp: '654321', acceptLanguage: null }])
})

void test('an accepted review code replaces the pending code as Better Auth stores it', async () => {
  const calls: unknown[] = []
  await primeReviewCode(
    {
      deleteVerificationByIdentifier: (identifier) => {
        calls.push(['delete', identifier])
        return Promise.resolve()
      },
      createVerificationValue: (data) => {
        calls.push(['create', data.identifier, data.value])
        assert.ok(data.expiresAt.getTime() <= Date.now() + 60_000)
        return Promise.resolve()
      },
    },
    'relecture-x1@example.test',
    '482913',
  )
  // Better Auth's own hash (storeOTP: 'hashed'): SHA-256 in base64url, no padding.
  const expected = createHash('sha256').update('482913').digest('base64url')
  assert.equal(storedCodeHash('482913'), expected)
  assert.deepEqual(calls, [
    ['delete', 'sign-in-otp-relecture-x1@example.test'],
    ['create', 'sign-in-otp-relecture-x1@example.test', `${expected}:0`],
  ])
})

// Not for every site of the starter (tests/kit-defaults.test.ts): a store review account is asked for.
void test('review account: only for a site that asks for it (modules.accounts.reviewAccount)', () => {
  assert.equal(reviewAccountOn({ modules: {} }), false)
  assert.equal(reviewAccountOn({ modules: { accounts: {} } }), false)
  assert.equal(reviewAccountOn({ modules: { accounts: { reviewAccount: true } } }), true)
})

void test('K3i : trouver ou ouvrir le compte d’une adresse, sans jamais en ouvrir un second', async () => {
  const users = new Map([['lea@example.test', { id: 'u-lea', email: 'lea@example.test' }]])
  const created: unknown[] = []
  const auth = {
    $context: Promise.resolve({
      internalAdapter: {
        findUserByEmail: (email: string) => {
          const user = users.get(email)
          return Promise.resolve(user ? { user } : null)
        },
        createUser: (
          data: { email: string; name: string; emailVerified: boolean },
          ctx: unknown,
        ) => {
          created.push([data, ctx])
          const user = { id: `u-${String(created.length)}`, email: data.email }
          users.set(data.email, user)
          return Promise.resolve(user)
        },
      },
    }),
  } as unknown as Parameters<typeof findOrCreateAuthUser>[0]
  // An address that has an account: that one, nothing opened.
  assert.deepEqual(
    await findOrCreateAuthUser(auth, { email: ' Lea@Example.test ', name: 'Léa', verified: false }),
    {
      id: 'u-lea',
      created: false,
    },
  )
  // A new address: one account, signed in by code, its address unconfirmed unless said.
  assert.deepEqual(
    await findOrCreateAuthUser(auth, { email: 'jean@example.test', name: 'Jean', verified: false }),
    {
      id: 'u-1',
      created: true,
    },
  )
  assert.deepEqual(created, [
    [{ email: 'jean@example.test', name: 'Jean', emailVerified: false }, { method: 'email-otp' }],
  ])
  assert.equal(
    (
      await findOrCreateAuthUser(auth, {
        email: 'jean@example.test',
        name: 'Jean',
        verified: false,
      })
    ).created,
    false,
  )
})

void test('K3i : se connecter par un code donne le compte et son cookie, une erreur de code reste une erreur', async () => {
  const asked: unknown[] = []
  const auth = {
    api: {
      signInEmailOTP: (args: { body: { email: string; otp: string } }) => {
        asked.push(args)
        if (args.body.otp !== '123456') return Promise.reject(new Error('INVALID_OTP'))
        return Promise.resolve({
          response: { user: { id: 'u-lea', email: 'lea@example.test' } },
          headers: new Headers({ 'set-cookie': 'customer.session_token=abc' }),
        })
      },
    },
  } as unknown as Parameters<typeof authSignInByCode>[0]
  const headers = new Headers({ origin: 'https://site.test' })
  assert.deepEqual(await authSignInByCode(auth, 'lea@example.test', '123456', headers), {
    authUserId: 'u-lea',
    email: 'lea@example.test',
    setCookie: 'customer.session_token=abc',
  })
  await assert.rejects(authSignInByCode(auth, 'lea@example.test', '000000', headers), /INVALID_OTP/)
  assert.deepEqual(asked[0], {
    body: { email: 'lea@example.test', otp: '123456' },
    headers,
    returnHeaders: true,
  })
})

void test('K3i : le jeton de suppression d’un compte de démo, rangé comme Better Auth le range, 24 heures', async () => {
  const rows: unknown[] = []
  const auth = {
    $context: Promise.resolve({
      internalAdapter: {
        findUserByEmail: (email: string) =>
          Promise.resolve(email === 'demo@demo.test' ? { user: { id: 'u-demo' } } : null),
        createVerificationValue: (row: unknown) => {
          rows.push(row)
          return Promise.resolve(row)
        },
      },
    }),
  } as unknown as Parameters<typeof demoDeletionToken>[0]
  const now = new Date('2026-12-31T20:00:00.000Z')
  const token = await demoDeletionToken(auth, 'demo@demo.test', now, () => 'ab'.repeat(16))
  assert.equal(token, 'ab'.repeat(16))
  assert.deepEqual(rows, [
    {
      identifier: `delete-account-${'ab'.repeat(16)}`,
      value: 'u-demo',
      expiresAt: new Date('2027-01-01T20:00:00.000Z'),
    },
  ])
  await assert.rejects(demoDeletionToken(auth, 'absent@demo.test', now), /absent/)
})

void test('K3h : lastSessionUses donne la dernière utilisation des sessions de chaque compte, d’un coup', async () => {
  const sessions = [
    {
      userId: 'u1',
      createdAt: new Date('2026-10-01T09:00:00Z'),
      updatedAt: new Date('2026-10-20T18:00:00Z'),
    },
    {
      userId: 'u1',
      createdAt: new Date('2026-12-01T08:00:00Z'),
      updatedAt: '2026-12-02T08:00:00.000Z',
    },
    {
      userId: 'u2',
      createdAt: new Date('2026-11-05T10:00:00Z'),
      updatedAt: new Date('2026-11-01T10:00:00Z'),
    },
  ]
  const reads: string[][] = []
  const auth = {
    $context: Promise.resolve({
      adapter: {
        findMany: ({ model, where }: { model: string; where: { value: string[] }[] }) => {
          assert.equal(model, 'session')
          const wanted = where[0]?.value ?? []
          reads.push(wanted)
          return Promise.resolve(sessions.filter((one) => wanted.includes(one.userId)))
        },
      },
    }),
  } as unknown as Parameters<typeof authLastSessionUses>[0]
  const found = await authLastSessionUses(auth, ['u1', 'u2', 'u3', 'u1'])
  assert.deepEqual(found.get('u1'), new Date('2026-12-02T08:00:00.000Z'))
  // The later of the two dates of a session, whichever it is.
  assert.deepEqual(found.get('u2'), new Date('2026-11-05T10:00:00Z'))
  assert.equal(found.has('u3'), false)
  assert.deepEqual(reads, [['u1', 'u2', 'u3']])
  assert.equal((await authLastSessionUses(auth, [])).size, 0)
})

void test('K3g : accountsById lit plusieurs comptes d’un coup, par pages de 500, sans les comptes supprimés', async () => {
  const opened = new Date('2026-11-02T09:00:00.000Z')
  const users = Array.from({ length: 501 }, (_, n) => ({
    id: `user-${String(n)}`,
    email: `p${String(n)}@example.test`,
    name: n === 0 ? '' : `Personne ${String(n)}`,
    createdAt: opened,
  }))
  const reads: number[] = []
  const auth = {
    $context: Promise.resolve({
      adapter: {
        findMany: ({ where }: { where: { value: string[] }[] }) => {
          const wanted = where[0]?.value ?? []
          reads.push(wanted.length)
          return Promise.resolve(users.filter((user) => wanted.includes(user.id)))
        },
      },
    }),
  } as unknown as Parameters<typeof authUsersById>[0]
  const ids = [...users.map((user) => user.id), 'user-supprime', 'user-1']
  const found = await authUsersById(auth, ids)
  assert.equal(found.size, 501)
  assert.deepEqual(found.get('user-1'), {
    email: 'p1@example.test',
    name: 'Personne 1',
    createdAt: opened,
  })
  assert.equal(found.get('user-0')?.name, null)
  assert.equal(found.has('user-supprime'), false)
  // 502 identifiants différents : deux pages, jamais une lecture par personne.
  assert.deepEqual(reads, [500, 2])
  assert.equal((await authUsersById(auth, [])).size, 0)
})

void test('K3f : accountById donne l’adresse, le nom et la date d’ouverture d’un compte, lus à chaque fois', async () => {
  const opened = new Date('2026-11-02T09:00:00.000Z')
  const users = new Map([
    ['user-1', { id: 'user-1', email: 'lea@example.test', name: 'Léa Fabre', createdAt: opened }],
    [
      'user-2',
      { id: 'user-2', email: 'sans-nom@example.test', name: '', createdAt: opened.toISOString() },
    ],
  ])
  const auth = {
    $context: Promise.resolve({
      internalAdapter: { findUserById: (id: string) => Promise.resolve(users.get(id) ?? null) },
    }),
  } as unknown as Parameters<typeof authUserRecord>[0]
  assert.deepEqual(await authUserRecord(auth, 'user-1'), {
    email: 'lea@example.test',
    name: 'Léa Fabre',
    createdAt: opened,
  })
  // A name left empty is no name; a date read as text is a date.
  assert.deepEqual(await authUserRecord(auth, 'user-2'), {
    email: 'sans-nom@example.test',
    name: null,
    createdAt: opened,
  })
  assert.equal(await authUserRecord(auth, 'user-3'), null)
  assert.equal(await authUserRecord(auth, ''), null)
})

void test('accountEmail: the email of an account, read from its id each time it serves, null without one', async () => {
  // Règle « une personne se range par son compte » : a module keeps the account id, never the
  // address, and reads the address only when an email goes. Three modules of a site had each
  // their own copy of this reader (série 23, 26 December 2026).
  const users = new Map([['user-1', { id: 'user-1', email: 'ancienne@example.test' }]])
  const asked: string[] = []
  const auth = {
    $context: Promise.resolve({
      internalAdapter: {
        findUserById: (id: string) => {
          asked.push(id)
          return Promise.resolve(users.get(id) ?? null)
        },
      },
    }),
  } as unknown as Parameters<typeof authUserEmail>[0]
  assert.equal(await authUserEmail(auth, 'user-1'), 'ancienne@example.test')
  // The address changed: the next read gives the new one, nothing is kept between two reads.
  users.set('user-1', { id: 'user-1', email: 'nouvelle@example.test' })
  assert.equal(await authUserEmail(auth, 'user-1'), 'nouvelle@example.test')
  // A deleted account, or no id at all: no address (the caller decides), and no read for nothing.
  assert.equal(await authUserEmail(auth, 'user-2'), null)
  assert.equal(await authUserEmail(auth, ''), null)
  assert.deepEqual(asked, ['user-1', 'user-1', 'user-2'])
  // The module's server entry gives it to the other modules (import through accounts/server).
  assert.match(
    readFileSync('src/modules/accounts/server.ts', 'utf8'),
    /export async function accountEmail\(authUserId: string\): Promise<string \| null>/,
  )
})

void test('signedInStanding: the signed-in account as a guard reads it, its id, age and confirmed email; null signed out', async () => {
  // Série 24: a guard before an action of a signed-in person (an account a week old, a confirmed
  // email) reads the account here, never its address, and never extends the session.
  const asked: unknown[] = []
  const authWith = (session: unknown) =>
    ({
      api: {
        getSession: (options: unknown) => {
          asked.push(options)
          return Promise.resolve(session)
        },
      },
    }) as unknown as Parameters<typeof authStanding>[0]
  const headers = new Headers({ cookie: 'session=1' })
  const standing = await authStanding(
    authWith({
      user: {
        id: 'user-1',
        email: 'personne@example.test',
        createdAt: '2026-12-01T10:00:00.000Z',
        emailVerified: true,
      },
    }),
    headers,
  )
  assert.deepEqual(standing, {
    authUserId: 'user-1',
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
    emailVerified: true,
  })
  assert.deepEqual(asked, [{ headers, query: { disableRefresh: true } }])
  assert.equal(await authStanding(authWith(null), headers), null)
  assert.match(
    readFileSync('src/modules/accounts/server.ts', 'utf8'),
    /export async function signedInStanding\(headers: Headers\): Promise<AccountStanding \| null>/,
  )
})
