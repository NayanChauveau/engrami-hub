// Passkeys without a database (connexion pour 5 ans, K4c; CPT-098 to CPT-101, CPT-103, CPT-104):
// the Better Auth bridge (adapters/better-auth/passkeys.ts) on an instance of the module's own
// options over Better Auth's memory adapter, and the module's rules as server.ts hands them in
// (application/passkeys.ts), with an in-memory store for the codes. The integration suite plays the
// same routes on PostgreSQL; this one travels with the `accounts` piece, so every site covers them.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { makeSignature } from 'better-auth/crypto'
import {
  getAuthOptions,
  placeholderSenders,
  type AuthSenders,
} from '../src/modules/accounts/adapters/better-auth/auth'
import {
  noPasskeys,
  passkeyPlugin,
  PASSKEY_REGISTER_PATH,
  type PasskeyDeps,
} from '../src/modules/accounts/adapters/better-auth/passkeys'
import {
  PASSKEY_STEP_UP,
  passkeyOfferDueFor,
  passkeyRules,
} from '../src/modules/accounts/application/passkeys'
import { stepUpCrypto } from '../src/modules/accounts/adapters/crypto/step-up-code'
import type {
  StepUpDeps,
  StepUpStore,
  StoredStepUp,
} from '../src/modules/accounts/application/step-up'
import type { AccountCodeMessage } from '../src/modules/accounts/application/sign-in-link'
import {
  closeAuth,
  openSignInMethods,
  passkeyOfferDue,
  passkeySignIn,
} from '../src/modules/accounts/server'

const appURL = 'http://localhost:3000'
const minute = 60_000

/** Tables in memory, each made the first time Better Auth names it. */
function memoryTables() {
  const tables: Record<string, Record<string, unknown>[]> = {}
  return new Proxy(tables, {
    get: (target, model: string) => (target[model] ??= []),
    has: () => true,
  })
}

/** The module's options over memory, as createAuth builds them for a site that opens passkeys. */
function passkeySite(passkeys: PasskeyDeps) {
  // The options read `DATABASE_URL` for their pool, which never connects here.
  process.env['DATABASE_URL'] ||= 'postgresql://unit:unit@127.0.0.1:1/unit_test'
  const told: { kind: string; notice: boolean }[] = []
  const senders: AuthSenders = {
    ...placeholderSenders,
    securityEventTold: (event) => {
      told.push({ kind: event.kind, notice: event.notice })
      return Promise.resolve()
    },
    passkeys,
  }
  const db = memoryTables()
  const rows = (model: string) => (db[model] ??= [])
  const auth = betterAuth({
    ...getAuthOptions(senders, appURL, { methods: ['email-code', 'passkey'], siteName: 'Site' }),
    database: memoryAdapter(db),
  })
  const signedIn = async (openedMinutesAgo: number) => {
    const context = await auth.$context
    const email = `passkey-${String(Math.random()).slice(2, 10)}@example.test`
    const user = await context.internalAdapter.createUser(
      { email, name: '', emailVerified: true },
      { method: 'email-otp' },
    )
    const session = await context.internalAdapter.createSession(user.id)
    const row = rows('session').find((stored) => stored['token'] === session.token)
    assert.ok(row, 'the session is kept')
    row['createdAt'] = new Date(Date.now() - openedMinutesAgo * minute)
    const signature = await makeSignature(session.token, context.secret)
    return {
      user,
      session,
      cookie: `${context.authCookies.sessionToken.name}=${session.token}.${signature}`,
    }
  }
  const call = async (path: string, cookie?: string, body?: unknown) => {
    const response = await auth.handler(
      new Request(`${appURL}/api/auth${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          origin: appURL,
          'accept-language': 'en-GB,en;q=0.9',
          ...(cookie ? { cookie } : {}),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    )
    const text = await response.text()
    return { status: response.status, json: (text ? JSON.parse(text) : null) as unknown }
  }
  return { auth, rows, told, signedIn, call }
}

/** The bridge's dependencies, recorded: the code is always 123456. */
function fakeRules() {
  const sent: string[] = []
  const granted = new Set<string>()
  const rules: PasskeyDeps = {
    recent: (openedAt, now) => now.getTime() - new Date(openedAt).getTime() < 10 * minute,
    nameOf: () => 'iPhone',
    sendCode: (user) => {
      sent.push(user.email)
      return Promise.resolve()
    },
    check: (_id, code) =>
      Promise.resolve(code === '123456' ? 'ok' : code === '999999' ? 'expired' : 'wrong'),
    grant: (id, sessionId) => {
      granted.add(`${id}:${sessionId}`)
      return Promise.resolve()
    },
    held: (id, sessionId) => Promise.resolve(granted.has(`${id}:${sessionId}`)),
  }
  return { rules, sent }
}

const codeOf = (json: unknown) => Reflect.get(Object(json), 'code') as unknown

void test('K4c : CPT-100 et CPT-101, la feuille du système ne s’ouvre qu’à un compte connecté depuis peu, ou après son code', async () => {
  const { rules, sent } = fakeRules()
  const { signedIn, call } = passkeySite(rules)

  // CPT-100: no passkey without an account.
  assert.equal((await call(PASSKEY_REGISTER_PATH)).status, 401)

  // Signed in a minute ago: no code, the sheet at once, on this site's domain and name.
  const recent = await signedIn(1)
  assert.deepEqual((await call('/account/passkeys/code', recent.cookie, {})).json, {
    needed: false,
  })
  const options = await call(PASSKEY_REGISTER_PATH, recent.cookie)
  assert.equal(options.status, 200)
  assert.deepEqual(Reflect.get(Object(options.json), 'rp'), { name: 'Site', id: 'localhost' })
  assert.deepEqual(sent, [])

  // Signed in an hour ago: the code first, typed right, for this session only.
  const late = await signedIn(60)
  const refused = await call(PASSKEY_REGISTER_PATH, late.cookie)
  assert.equal(refused.status, 403)
  assert.equal(codeOf(refused.json), 'RECENT_SIGN_IN_REQUIRED')
  assert.deepEqual((await call('/account/passkeys/code', late.cookie, {})).json, { needed: true })
  assert.deepEqual(sent, [late.user.email])

  const malformed = await call('/account/passkeys/confirm', late.cookie, { code: '12' })
  assert.equal(malformed.status, 400)
  assert.equal(codeOf(malformed.json), 'WRONG_CODE')
  assert.equal((await call('/account/passkeys/confirm', late.cookie, {})).status, 400)
  const wrong = await call('/account/passkeys/confirm', late.cookie, { code: '000000' })
  assert.equal(wrong.status, 403)
  assert.equal(codeOf(wrong.json), 'WRONG_CODE')
  const expired = await call('/account/passkeys/confirm', late.cookie, { code: '999999' })
  assert.equal(expired.status, 403)
  assert.equal(codeOf(expired.json), 'CODE_EXPIRED')
  assert.equal((await call(PASSKEY_REGISTER_PATH, late.cookie)).status, 403)

  // Spaces typed in the code are fine (« 123 456 »).
  const right = await call('/account/passkeys/confirm', late.cookie, { code: '123 456' })
  assert.deepEqual([right.status, right.json], [200, { status: true }])
  assert.equal((await call(PASSKEY_REGISTER_PATH, late.cookie)).status, 200)

  // Another account, signed in as long ago, stays closed; so do the routes without a session.
  const other = await signedIn(60)
  assert.equal((await call(PASSKEY_REGISTER_PATH, other.cookie)).status, 403)
  assert.equal((await call('/account/passkeys/code', undefined, {})).status, 401)
  assert.equal((await call('/account/passkeys/confirm', undefined, { code: '123456' })).status, 401)
  assert.equal((await call('/account/passkeys')).status, 401)
})

void test('K4c : CPT-103 et CPT-104, la liste des passkeys du compte, puis une supprimée, au journal sans avis', async () => {
  const { rules } = fakeRules()
  const { rows, told, signedIn, call } = passkeySite(rules)
  const mine = await signedIn(60)
  const other = await signedIn(60)
  const row = (id: string, userId: string, fields: Record<string, unknown>) => ({
    id,
    publicKey: 'key',
    userId,
    credentialID: `cred-${id}`,
    counter: 0,
    deviceType: 'multiDevice',
    backedUp: true,
    ...fields,
  })
  rows('passkey').push(
    row('pk-mac', mine.user.id, { name: 'Mac', createdAt: new Date(), lastUsedAt: null }),
    row('pk-iphone', mine.user.id, {
      name: 'iPhone',
      createdAt: new Date(Date.now() - 2 * 24 * 60 * minute).toISOString(),
      lastUsedAt: new Date().toISOString(),
    }),
    row('pk-nameless', mine.user.id, { name: null, createdAt: null, lastUsedAt: null }),
    row('pk-other', other.user.id, { name: 'Pixel', createdAt: new Date(), lastUsedAt: null }),
  )

  const listed = await call('/account/passkeys', mine.cookie)
  assert.equal(listed.status, 200)
  const passkeys = Reflect.get(Object(listed.json), 'passkeys') as {
    id: string
    name: string
    createdAt: string | null
    lastUsedAt: string | null
  }[]
  // Oldest first, a passkey without a date before all; another account's never shows.
  assert.deepEqual(
    passkeys.map((passkey) => [
      passkey.name,
      passkey.createdAt !== null,
      passkey.lastUsedAt !== null,
    ]),
    [
      ['Passkey', false, false],
      ['iPhone', true, true],
      ['Mac', true, false],
    ],
  )

  const removed = await call('/passkey/delete-passkey', mine.cookie, { id: 'pk-mac' })
  assert.equal(removed.status, 200)
  assert.deepEqual(told.at(-1), { kind: 'passkey.removed', notice: false })
  assert.deepEqual(
    rows('passkey').map((stored) => stored['id']),
    ['pk-iphone', 'pk-nameless', 'pk-other'],
  )

  // A refused removal (another account's passkey) writes nothing to the journal.
  const before = told.length
  const refused = await call('/passkey/delete-passkey', mine.cookie, { id: 'pk-other' })
  assert.notEqual(refused.status, 200)
  assert.equal(told.length, before)
  assert.equal(rows('passkey').length, 3)
})

void test('K4c : sans règles de passkeys, aucune feuille ne s’ouvre et aucun code ne part', async () => {
  assert.equal(noPasskeys.recent(new Date(), new Date()), false)
  assert.equal(noPasskeys.nameOf('iPhone · Safari'), 'Passkey')
  assert.equal(await noPasskeys.check('compte-a', '123456'), 'expired')
  assert.equal(await noPasskeys.held('compte-a', 'session-a'), false)
  await assert.rejects(noPasskeys.sendCode({ id: 'compte-a', email: 'a@example.test' }, null))
  await assert.rejects(noPasskeys.grant('compte-a', 'session-a'))
  const { signedIn, call } = passkeySite(noPasskeys)
  const late = await signedIn(1)
  assert.equal((await call(PASSKEY_REGISTER_PATH, late.cookie)).status, 403)
})

void test('K4c : le module de passkeys du site, son domaine et son nom', () => {
  for (const [baseURL, rpID, origin] of [
    ['https://www.example.test', 'www.example.test', 'https://www.example.test'],
    ['http://localhost:3000', 'localhost', 'http://localhost:3000'],
    [undefined, 'localhost', undefined],
  ] as const) {
    const plugin = passkeyPlugin(baseURL, 'Site', noPasskeys) as unknown as {
      id: string
      options?: Record<string, unknown>
    }
    assert.equal(plugin.id, 'passkey')
    if (plugin.options) {
      assert.equal(plugin.options['rpID'], rpID)
      assert.equal(plugin.options['rpName'], 'Site')
      assert.equal(plugin.options['origin'], origin)
    }
  }
})

/** An in-memory store, as the verification table keeps the codes. */
function memoryStore(): StepUpStore {
  const rows = new Map<string, StoredStepUp>()
  return {
    put: async (key, stored) => void rows.set(key, { ...stored }),
    read: async (key) => rows.get(key) ?? null,
    countWrong: async (key, wrong) => {
      const row = rows.get(key)
      if (row) rows.set(key, { ...row, wrong })
    },
    consume: async (key) => rows.delete(key),
    remove: async (key) => void rows.delete(key),
  }
}

void test('K4c : les règles que server.ts donne au pont, un code par email puis la feuille pour cette session', async () => {
  const store = memoryStore()
  const clock = { now: new Date('2027-01-04T10:00:00Z') }
  const stepUp: StepUpDeps = { store, ...stepUpCrypto('test-secret'), now: () => clock.now }
  const mails: AccountCodeMessage[] = []
  const rules = passkeyRules(
    () => stepUp,
    {
      sendPasskeyCode: (message) => {
        mails.push(message)
        return Promise.resolve()
      },
    },
    { locales: ['fr', 'en'], defaultLocale: 'fr' },
  )
  assert.equal(PASSKEY_STEP_UP, 'passkey')
  assert.equal(rules.nameOf('iPhone · Safari'), 'iPhone')
  assert.equal(rules.recent(new Date(clock.now.getTime() - minute), clock.now), true)
  assert.equal(rules.recent(new Date(clock.now.getTime() - 11 * minute), clock.now), false)

  // The code goes to the account's address, in the language the request asks (else the site's).
  await rules.sendCode({ id: 'compte-a', email: 'a@example.test' }, 'en-GB,en;q=0.9')
  await rules.sendCode({ id: 'compte-b', email: 'b@example.test' }, null)
  assert.deepEqual(
    mails.map((mail) => [mail.to, mail.locale]),
    [
      ['a@example.test', 'en'],
      ['b@example.test', 'fr'],
    ],
  )
  const [first, second] = mails
  assert.match(first?.code ?? '', /^\d{6}$/)

  // Right, it opens the gesture for this session; another session, another account: closed.
  const wrong = first?.code === '000000' ? '111111' : '000000'
  assert.equal(await rules.check('compte-a', wrong), 'wrong')
  assert.equal(
    await rules.check('compte-a', second?.code ?? ''),
    first?.code === second?.code ? 'ok' : 'wrong',
  )
  assert.equal(await rules.check('compte-b', second?.code ?? ''), 'ok')
  assert.equal(await rules.check('compte-b', second?.code ?? ''), 'expired', 'a code serves once')
  assert.equal(await rules.held('compte-b', 'session-b'), false)
  await rules.grant('compte-b', 'session-b')
  assert.equal(await rules.held('compte-b', 'session-b'), true)
  assert.equal(await rules.held('compte-b', 'session-c'), false)
  assert.equal(await rules.held('compte-a', 'session-b'), false)
  // Ten minutes later the gesture closes again.
  clock.now = new Date(clock.now.getTime() + 11 * minute)
  assert.equal(await rules.held('compte-b', 'session-b'), false)
})

void test('K4c : CPT-098, la question après la connexion, seulement où le site ouvre les passkeys et juste après', async () => {
  const now = new Date('2027-01-04T10:00:00Z')
  const opened = (minutesAgo: number) => ({
    createdAt: new Date(now.getTime() - minutesAgo * minute),
  })
  assert.equal(passkeyOfferDueFor(true, opened(1), now), true)
  assert.equal(
    passkeyOfferDueFor(true, { createdAt: opened(2).createdAt.toISOString() }, now),
    true,
  )
  assert.equal(passkeyOfferDueFor(true, opened(11), now), false)
  assert.equal(passkeyOfferDueFor(false, opened(1), now), false)
  assert.equal(passkeyOfferDueFor(true, null, now), false)
  assert.equal(passkeyOfferDueFor(true, undefined, now), false)
  // The site's own answer: passkeys open where its sign-in methods list them (CPT-097).
  assert.equal(passkeySignIn(), openSignInMethods().includes('passkey'))
  // Without a session (no cookie), never asked; the instance's pool never connects.
  process.env['DATABASE_URL'] ||= 'postgresql://unit:unit@127.0.0.1:1/unit_test'
  try {
    assert.equal(await passkeyOfferDue(new Headers()), false)
  } finally {
    await closeAuth()
  }
})
