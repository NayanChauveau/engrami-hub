import assert from 'node:assert/strict'
import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto'
import pg from 'pg'
import { betterAuth } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { makeSignature } from 'better-auth/crypto'
import { createLocalReq, getPayload, handleEndpoints } from 'payload'
import config from '../src/payload.config'
import {
  authRateLimit,
  createAuth,
  deleteAuthUser,
  getAuthOptions,
  placeholderSenders,
} from '../src/modules/accounts/adapters/better-auth/auth'
import {
  accountRecords,
  closeAuth,
  getAuth,
  signInMethods,
  sweepOrphans,
} from '../src/modules/accounts/server'
import { googleErrorCallback } from '../src/modules/accounts/paths'
import {
  EMAIL_LIMITS,
  NETWORK_LIMITS,
  codesBlocked,
  countFailure,
  FAILURE_ALERT_PER_HOUR,
  SITE_FAILURES_KEY,
  countNetwork,
  countSend,
  emailLimitKeys,
  networkLimitKeys,
} from '../src/modules/accounts/adapters/better-auth/email-limits'
import { deleteAccount } from '../src/modules/accounts/application/delete-account'
import { Customers, accountsModule } from '../src/modules/accounts/module'
import { jobPurgeStatements, taskSlugs } from '../scripts/module-removal.mjs'
import { ensureCustomer } from '../src/modules/accounts/adapters/payload/strategy'
import { deleteCustomer } from '../src/modules/accounts/adapters/payload/Customers'
import * as orphanSweepMigration from '../src/migrations/20261125_152000_accounts_orphan_sweep'
import { sql } from '@payloadcms/db-postgres'
import { present } from './support/present'

// Runs on a database where `payload migrate` applied every migration to an empty schema.
const connectionString = process.env['DATABASE_URL'] || ''
if (!new URL(connectionString).pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise.')
const appURL = present(process.env['APP_URL'])
// Google sign-in on, before the first getAuth(): test credentials, Google's token endpoint faked
// below (272, CPT-071 to CPT-074).
process.env['GOOGLE_CLIENT_ID'] = 'test-google-id'
process.env['GOOGLE_CLIENT_SECRET'] = 'test-google-secret'
// Apple too (CPT-071, CPT-073): a key of the test's own; Apple's token endpoint faked below.
process.env['APPLE_CLIENT_ID'] = 'com.example.test'
process.env['APPLE_TEAM_ID'] = 'TEAM123456'
process.env['APPLE_KEY_ID'] = 'KEY1234567'
// The app's native sheets (CPT-071): its clients at Google, its bundle at Apple.
process.env['GOOGLE_IOS_CLIENT_ID'] = 'test-google-ios'
process.env['APPLE_APP_BUNDLE_ID'] = 'com.example.app'
process.env['APPLE_PRIVATE_KEY'] = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  .privateKey.export({ format: 'pem', type: 'pkcs8' })
  .toString()
const client = new pg.Client({ connectionString })
await client.connect()
const payload = await getPayload({ config })

/** A Better Auth user and a session created by the server API, as the visitor's cookie. */
async function visitor() {
  const context = await getAuth().$context
  const email = `visitor-${randomBytes(4).toString('hex')}@example.test`
  const user = await context.internalAdapter.createUser(
    { email, name: '', emailVerified: true },
    { method: 'magic-link' },
  )
  const session = await context.internalAdapter.createSession(user.id)
  const signature = await makeSignature(session.token, context.secret)
  return {
    authUser: user,
    cookie: `${context.authCookies.sessionToken.name}=${session.token}.${signature}`,
  }
}

interface Call {
  cookie?: string
  origin?: string
  site?: string
  method?: string
  body?: unknown
}
/** Payload's REST API in process, exactly as the Next.js route calls it. */
async function api(path: string, call: Call = {}) {
  const headers = new Headers()
  if (call.cookie) headers.set('cookie', call.cookie)
  if (call.origin) headers.set('origin', call.origin)
  if (call.site) headers.set('sec-fetch-site', call.site)
  if (call.body !== undefined) headers.set('content-type', 'application/json')
  const response = await handleEndpoints({
    config,
    request: new Request(`${appURL}/api${path}`, {
      method: call.method ?? 'GET',
      headers,
      ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
    }),
  })
  const json: unknown = await response.json()
  return { status: response.status, json }
}
const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
const meUser = async (collection: string, call: Call) =>
  field((await api(`/${collection}/me`, call)).json, 'user') ?? null
/** Better Auth's own routes in process, as the site's pages call them. */
async function authRoute(path: string, call: Call = {}) {
  const headers = new Headers({ origin: call.origin ?? appURL })
  if (call.cookie) headers.set('cookie', call.cookie)
  if (call.body !== undefined) headers.set('content-type', 'application/json')
  return getAuth().handler(
    new Request(`${appURL}/api/auth${path}`, {
      method: call.method ?? 'GET',
      headers,
      ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
    }),
  )
}
/** The visitor asks to delete their account: Better Auth stores a token and sends the email. */
async function requestDeletion(cookie: string, authUserId: string) {
  const response = await authRoute('/delete-user', {
    cookie,
    method: 'POST',
    body: { callbackURL: '/fr/compte/supprime' },
  })
  assert.equal(response.status, 200)
  const pending = await client.query<{ identifier: string; expiresAt: Date }>(
    `SELECT identifier, "expiresAt" FROM auth.verification
     WHERE value = $1 AND identifier LIKE 'delete-account-%'`,
    [authUserId],
  )
  assert.equal(pending.rowCount, 1, 'one pending deletion token')
  const row = present(pending.rows[0])
  return { token: row.identifier.slice('delete-account-'.length), expiresAt: row.expiresAt }
}
const deletionLink = (token: string) =>
  `/delete-user/callback?token=${token}&callbackURL=${encodeURIComponent('/fr/compte/supprime')}`
/** What is left of a visitor in the `auth` schema. */
async function authRows(authUserId: string) {
  const count = async (table: string, column: string) =>
    Number(
      (
        await client.query<{ count: string }>(
          `SELECT count(*) FROM auth.${table} WHERE "${column}" = $1`,
          [authUserId],
        )
      ).rows[0]?.count,
    )
  return {
    user: await count('"user"', 'id'),
    session: await count('session', 'userId'),
    account: await count('account', 'userId'),
  }
}
/** A visitor with a session, a linked account row and their `customers` document. */
async function signedInVisitor() {
  const signedIn = await visitor()
  const context = await getAuth().$context
  await context.internalAdapter.createAccount({
    userId: signedIn.authUser.id,
    providerId: 'magic-link',
    accountId: signedIn.authUser.id,
  })
  assert.ok(await meUser('customers', { cookie: signedIn.cookie, origin: appURL }))
  assert.deepEqual(await authRows(signedIn.authUser.id), { user: 1, session: 1, account: 1 })
  return signedIn
}
const gone = { user: 0, session: 0, account: 0 }

/**
 * Faults injected in the database itself, so that the real paths fail where production could:
 * `customers` refuses to delete a row, `auth-user` refuses to delete a user, and `after-user` lets
 * the user go but recreates its customer (a request that read the session just before) and then
 * refuses to delete that one. Armed per Better Auth id, in a schema of the test database only.
 */
await client.query(`
  CREATE SCHEMA IF NOT EXISTS test_faults;
  CREATE TABLE IF NOT EXISTS test_faults.armed (
    auth_user_id text NOT NULL, fault text NOT NULL, PRIMARY KEY (auth_user_id, fault));
  CREATE OR REPLACE FUNCTION test_faults.customer_deleted() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF EXISTS (SELECT 1 FROM test_faults.armed WHERE auth_user_id = OLD.auth_user_id
               AND fault = 'customers') THEN
      RAISE EXCEPTION 'injected customers failure';
    END IF;
    RETURN OLD;
  END $$;
  CREATE OR REPLACE TRIGGER test_faults_customers BEFORE DELETE ON public.customers
    FOR EACH ROW EXECUTE FUNCTION test_faults.customer_deleted();
  CREATE OR REPLACE FUNCTION test_faults.user_deleted() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF EXISTS (SELECT 1 FROM test_faults.armed WHERE auth_user_id = OLD.id
               AND fault = 'auth-user') THEN
      RAISE EXCEPTION 'injected auth user failure';
    END IF;
    IF EXISTS (SELECT 1 FROM test_faults.armed WHERE auth_user_id = OLD.id
               AND fault = 'after-user') THEN
      INSERT INTO public.customers (auth_user_id, email) VALUES (OLD.id, OLD.email);
      INSERT INTO test_faults.armed VALUES (OLD.id, 'customers') ON CONFLICT DO NOTHING;
    END IF;
    RETURN OLD;
  END $$;
  CREATE OR REPLACE TRIGGER test_faults_user BEFORE DELETE ON auth."user"
    FOR EACH ROW EXECUTE FUNCTION test_faults.user_deleted();
`)
const arm = (authUserId: string, fault: 'customers' | 'auth-user' | 'after-user') =>
  client.query('INSERT INTO test_faults.armed VALUES ($1, $2)', [authUserId, fault])
const disarm = (authUserId: string) =>
  client.query('DELETE FROM test_faults.armed WHERE auth_user_id = $1', [authUserId])
const pendingDeletions = async (authUserId: string) =>
  (
    await client.query(
      `SELECT 1 FROM auth.verification WHERE value = $1 AND identifier LIKE 'delete-account-%'`,
      [authUserId],
    )
  ).rowCount
/** Ages a customer as the sweep sees it. */
const backdate = (authUserId: string) =>
  client.query(
    `UPDATE customers SET created_at = now() - interval '1 hour' WHERE auth_user_id = $1`,
    [authUserId],
  )
const customersOf = async (authUserId: string) =>
  (
    await payload.find({
      collection: 'customers',
      where: { authUserId: { equals: authUserId } },
      overrideAccess: true,
      depth: 0,
    })
  ).docs

try {
  // The hand-written migration and Better Auth's own migration engine agree: nothing to do.
  const plan = await getMigrations(getAuthOptions(), { throwOnUnsafe: false })
  assert.deepEqual(plan.toBeCreated, [], 'Tables Better Auth manquantes après migration')
  assert.deepEqual(plan.toBeAdded, [], 'Colonnes Better Auth manquantes après migration')

  // Every table lives in the `auth` schema, none of them in `public`.
  const tables = await client.query<{ table_schema: string; table_name: string }>(
    `SELECT table_schema, table_name FROM information_schema.tables
     WHERE table_name IN ('user', 'session', 'account', 'verification', 'rateLimit')`,
  )
  assert.deepEqual(
    tables.rows.map((row) => `${row.table_schema}.${row.table_name}`).sort(),
    ['account', 'rateLimit', 'session', 'user', 'verification'].map((name) => `auth.${name}`),
  )

  // No foreign key crosses the two schemas (drizzle would propose to drop it).
  const crossing = await client.query(
    `SELECT conname FROM pg_constraint c
     JOIN pg_class a ON a.oid = c.conrelid JOIN pg_namespace an ON an.oid = a.relnamespace
     JOIN pg_class b ON b.oid = c.confrelid JOIN pg_namespace bn ON bn.oid = b.relnamespace
     WHERE c.contype = 'f' AND an.nspname <> bn.nspname`,
  )
  assert.deepEqual(crossing.rows, [])

  // The instance is a lazy singleton with its own settings.
  const auth = getAuth()
  assert.equal(getAuth(), auth)
  assert.equal(auth.options.basePath, '/api/auth')
  assert.equal(auth.options.advanced.cookiePrefix, 'customer')
  assert.equal(auth.options.rateLimit.storage, 'database')
  assert.equal(auth.options.rateLimit.enabled, false, 'limiteur actif en production seulement')
  assert.deepEqual(auth.options.advanced.ipAddress.ipAddressHeaders, ['x-real-ip'])

  // customers me returns the customer for a valid session
  {
    const { authUser, cookie } = await visitor()
    assert.equal(await meUser('customers', { origin: appURL }), null, 'sans session')
    const me = await meUser('customers', { cookie, origin: appURL })
    assert.equal(field(me, 'authUserId'), authUser.id)
    assert.equal(field(me, 'email'), authUser.email)
    assert.equal(field(me, 'collection'), 'customers')
    assert.equal(field(me, '_strategy'), 'better-auth')
    // A browser request of the site itself without Origin (navigation, same-origin GET).
    for (const site of ['same-origin', 'same-site', 'none'])
      assert.equal(field(await meUser('customers', { cookie, site }), 'id'), field(me, 'id'), site)
    assert.equal((await customersOf(authUser.id)).length, 1)
  }

  // Payload requests never extend a session; Better Auth's get-session extends it with the cookie
  {
    const { cookie } = await visitor()
    const token = present(cookie.split('=')[1]?.split('.')[0])
    // Last used two days ago, five days left: past the one-day update age, a refresh is due
    // (CPT-102: it goes on for its client's length from now).
    await client.query(
      `UPDATE auth.session SET "expiresAt" = now() + interval '5 days',
        "updatedAt" = now() - interval '2 days' WHERE token = $1`,
      [token],
    )
    const expiry = async () =>
      (
        await client.query<{ expiresAt: Date }>(
          'SELECT "expiresAt" FROM auth.session WHERE token = $1',
          [token],
        )
      ).rows[0]?.expiresAt.getTime() ?? 0
    const before = await expiry()
    assert.ok(await meUser('customers', { cookie, origin: appURL }))
    assert.equal(await expiry(), before, 'Payload ne prolonge pas la session')
    const refreshed = await getAuth().handler(
      new Request(`${appURL}/api/auth/get-session`, { headers: { cookie } }),
    )
    assert.equal(refreshed.status, 200)
    assert.ok((await expiry()) > before + 86_400_000, 'get-session prolonge la session')
    assert.ok(
      refreshed.headers.getSetCookie().some((line) => line.startsWith('customer.session_token=')),
      'et renvoie le cookie avec sa nouvelle durée',
    )
  }

  // a request from another origin with the customer cookie is not authenticated
  {
    const { authUser, cookie } = await visitor()
    const customer = present(await meUser('customers', { cookie, origin: appURL }))
    const foreign = 'https://attacker.test'
    // Same rule as Payload's own cookie: an Origin outside `csrf` wins over Sec-Fetch-Site.
    for (const call of [
      { cookie, origin: foreign },
      { cookie, origin: foreign, site: 'same-origin' },
      { cookie, site: 'cross-site' },
      // No Origin and no Sec-Fetch-Site: not a browser of the site, refused like Payload does.
      { cookie },
    ])
      assert.equal(await meUser('customers', call), null, JSON.stringify(call))
    // The same list: the visitor's own document from the site, nothing from another origin.
    const own = await api('/customers', { cookie, origin: appURL })
    assert.deepEqual(
      (field(own.json, 'docs') as unknown[]).map((doc) => field(doc, 'id')),
      [field(customer, 'id')],
    )
    assert.equal((await api('/customers', { cookie, origin: foreign })).status, 403)
    assert.equal((await customersOf(authUser.id)).length, 1)
  }

  // concurrent first requests create exactly one customer
  {
    const { authUser, cookie } = await visitor()
    const users = await Promise.all(
      Array.from({ length: 8 }, () => meUser('customers', { cookie, origin: appURL })),
    )
    const ids = new Set(users.map((user) => field(user, 'id')))
    assert.equal(ids.size, 1, `un seul client attendu : ${JSON.stringify([...ids])}`)
    assert.ok(![...ids].includes(undefined), 'chaque requête est authentifiée')
    assert.equal((await customersOf(authUser.id)).length, 1)

    const direct = await visitor()
    const ensured = await Promise.all(
      Array.from({ length: 8 }, () =>
        ensureCustomer({ id: direct.authUser.id, email: direct.authUser.email }, payload),
      ),
    )
    assert.equal(new Set(ensured.map((customer) => customer.id)).size, 1)
    assert.equal((await customersOf(direct.authUser.id)).length, 1)
  }

  // a customer cannot change authUserId or email
  {
    const { authUser, cookie } = await visitor()
    const customer = present(await meUser('customers', { cookie, origin: appURL }))
    const id = String(field(customer, 'id'))
    const patched = await api(`/customers/${id}`, {
      cookie,
      origin: appURL,
      method: 'PATCH',
      body: { authUserId: 'someone-else', email: 'attacker@example.test' },
    })
    assert.equal(patched.status, 403)
    const created = await api('/customers', {
      cookie,
      origin: appURL,
      method: 'POST',
      body: { authUserId: 'someone-else', email: 'attacker@example.test' },
    })
    assert.equal(created.status, 403)
    const [stored] = await customersOf(authUser.id)
    assert.equal(present(stored).email, authUser.email)
    assert.equal(present(stored).authUserId, authUser.id)
    // Even the administration cannot rewrite them: they belong to Better Auth.
    for (const name of ['authUserId', 'email']) {
      const definition = Customers.fields.find((entry) => 'name' in entry && entry.name === name)
      const update = present(
        definition && 'access' in definition ? definition.access : undefined,
      ).update
      assert.equal(await present(update)({} as never), false, name)
    }
  }

  // a customer cannot read users or another customer
  {
    const first = await visitor()
    const second = await visitor()
    const mine = present(await meUser('customers', { cookie: first.cookie, origin: appURL }))
    const other = present(await meUser('customers', { cookie: second.cookie, origin: appURL }))
    const asFirst = { cookie: first.cookie, origin: appURL }
    assert.equal((await api('/users', asFirst)).status, 403)
    const list = await api('/customers', asFirst)
    assert.equal(list.status, 200)
    const docs = field(list.json, 'docs')
    assert.ok(Array.isArray(docs))
    assert.deepEqual(
      docs.map((doc: unknown) => field(doc, 'id')),
      [field(mine, 'id')],
    )
    assert.equal((await api(`/customers/${String(field(other, 'id'))}`, asFirst)).status, 404)
    const deleted = await api(`/customers/${String(field(mine, 'id'))}`, {
      ...asFirst,
      method: 'DELETE',
    })
    assert.equal(deleted.status, 403, 'un client ne se supprime pas par l’API de Payload')
  }

  // an admin session is not a customer and a customer is not an admin
  {
    const email = `admin-${randomBytes(4).toString('hex')}@example.test`
    const password = randomBytes(24).toString('hex')
    await payload.create({
      collection: 'users',
      data: { email, name: 'Administrateur', role: 'admin', password },
    })
    const { token } = await payload.login({ collection: 'users', data: { email, password } })
    const adminCookie = `payload-token=${present(token)}`
    assert.equal(
      field(await meUser('users', { cookie: adminCookie, origin: appURL }), 'email'),
      email,
    )
    assert.equal(await meUser('customers', { cookie: adminCookie, origin: appURL }), null)

    const { cookie } = await visitor()
    assert.ok(await meUser('customers', { cookie, origin: appURL }))
    assert.equal(await meUser('users', { cookie, origin: appURL }), null)
    // The rules themselves: an administrator reads and deletes, never creates nor edits.
    const admin = { req: { user: { collection: 'users', role: 'admin' } } } as never
    const access = present(Customers.access)
    assert.equal(await present(access.read)(admin), true)
    assert.equal(await present(access.delete)(admin), true)
    assert.equal(await present(access.create)(admin), false)
    assert.equal(await present(access.update)(admin), false)
    assert.equal(await present(access.admin)(admin), false)
    const customer = { req: { user: { collection: 'customers', id: 1, role: 'admin' } } } as never
    assert.equal(await present(access.delete)(customer), false, 'un rôle sur un client est ignoré')

    // An administrator who is also signed in as a visitor (both cookies) stays the administrator:
    // Payload's own session wins, even though the visitor strategy runs before `local-jwt`.
    const both = await visitor()
    const asBoth = { cookie: `${adminCookie}; ${both.cookie}`, origin: appURL }
    assert.equal(field(await meUser('users', asBoth), 'email'), email, 'admin with both cookies')
    assert.equal(await meUser('customers', asBoth), null, 'never the visitor')
    const { user: seen } = await payload.auth({
      headers: new Headers({ cookie: asBoth.cookie, 'sec-fetch-site': 'same-origin' }),
    })
    assert.equal(field(seen, 'collection'), 'users', 'maintenance sees the administrator')
    assert.equal((await customersOf(both.authUser.id)).length, 0, 'no customer created for it')
    // The visitor cookie alone still signs the visitor in.
    assert.ok(await meUser('customers', { cookie: both.cookie, origin: appURL }))
  }
  // a customer gets nothing from Payload's own collections; admin locking still works
  {
    const email = `locker-${randomBytes(4).toString('hex')}@example.test`
    const password = randomBytes(24).toString('hex')
    const admin = await payload.create({
      collection: 'users',
      data: { email, name: 'Administrateur', role: 'admin', password },
    })
    // An administrator whose session entered its code (payload-totp lets it through when on).
    const asAdmin = await createLocalReq(
      {
        user: Object.assign(
          { ...admin, collection: 'users' as const, hasTotp: true },
          { _strategy: 'totp' },
        ),
      },
      payload,
    )
    const { authUser, cookie } = await visitor()
    const asVisitor = { cookie, origin: appURL }
    assert.ok(await meUser('customers', asVisitor))
    const target = present((await customersOf(authUser.id))[0])
    // An account an administrator edits: customers takes no lock, only code writes it (locks.ts).
    const lock = await payload.create({
      collection: 'payload-locked-documents',
      data: {
        document: { relationTo: 'users', value: admin.id },
        user: { relationTo: 'users', value: admin.id },
      },
      req: asAdmin,
      overrideAccess: false,
    })
    const locks = await payload.find({
      collection: 'payload-locked-documents',
      where: { id: { equals: lock.id } },
      req: asAdmin,
      overrideAccess: false,
    })
    assert.equal(locks.totalDocs, 1, 'un administrateur lit ses verrous')

    const forged = {
      document: { relationTo: 'users', value: admin.id },
      user: { relationTo: 'users', value: admin.id },
    }
    for (const [path, method, body] of [
      ['/payload-locked-documents', 'GET'],
      [`/payload-locked-documents/${String(lock.id)}`, 'GET'],
      ['/payload-locked-documents', 'POST', forged],
      [`/payload-locked-documents/${String(lock.id)}`, 'PATCH', forged],
      [`/payload-locked-documents/${String(lock.id)}`, 'DELETE'],
      ['/payload-preferences', 'GET'],
      ['/payload-preferences', 'POST', { key: 'abuse', value: { big: 'x' } }],
      ['/payload-preferences/abuse', 'GET'],
      ['/payload-preferences/abuse', 'POST', { value: { big: 'x' } }],
      ['/payload-preferences/abuse', 'DELETE'],
      ['/globals/payload-jobs-stats', 'GET'],
      ['/customers/logout', 'POST'],
      ['/customers/refresh-token', 'POST'],
    ] as const) {
      const response = await api(path, { ...asVisitor, method, ...(body ? { body } : {}) })
      assert.equal(response.status, 403, `${method} ${path}`)
    }
    assert.equal(
      (
        await payload.count({
          collection: 'payload-locked-documents',
          where: { id: { equals: lock.id } },
        })
      ).totalDocs,
      1,
      'le verrou de l’administrateur reste',
    )
    assert.equal(
      (
        await payload.count({
          collection: 'payload-preferences',
          where: { 'user.relationTo': { equals: 'customers' } },
        })
      ).totalDocs,
      0,
    )
    // Every access rule of every Payload collection or global answers no to a visitor session.
    const asCustomer = await createLocalReq(
      {
        user: Object.assign(
          { ...target, collection: 'customers' as const },
          { _strategy: 'better-auth' },
        ),
      },
      payload,
    )
    const internal = [...payload.config.collections, ...payload.config.globals].filter((entity) =>
      entity.slug.startsWith('payload-'),
    )
    assert.ok(internal.some((entity) => entity.slug === 'payload-locked-documents'))
    assert.ok(internal.some((entity) => entity.slug === 'payload-preferences'))
    for (const entity of internal)
      for (const [operation, rule] of Object.entries(entity.access)) {
        if (typeof rule !== 'function') continue
        const result: unknown = await Reflect.apply(rule, undefined, [{ req: asCustomer }])
        assert.equal(result, false, `${entity.slug}.${operation}`)
      }
    // The administrator keeps preferences of their own through the same endpoints.
    const { token } = await payload.login({ collection: 'users', data: { email, password } })
    const asAdminCookie = { cookie: `payload-token=${present(token)}`, origin: appURL }
    const saved = await api('/payload-preferences/columns', {
      ...asAdminCookie,
      method: 'POST',
      body: { value: { kept: true } },
    })
    assert.equal(saved.status, 200)
    const read = await api('/payload-preferences/columns', asAdminCookie)
    assert.deepEqual(field(read.json, 'value'), { kept: true })
  }

  // deletion link without confirmation does nothing
  {
    const { authUser, cookie } = await signedInVisitor()
    const other = await signedInVisitor()
    const { token, expiresAt } = await requestDeletion(cookie, authUser.id)
    // Better Auth's default: the confirmation link is valid for 24 hours, as the email says.
    const lifetime = expiresAt.getTime() - Date.now()
    assert.ok(lifetime > 86_400_000 - 120_000 && lifetime <= 86_400_000, String(lifetime))
    // Asking is not deleting: the account and its session stay until the link is opened.
    assert.deepEqual(await authRows(authUser.id), { user: 1, session: 1, account: 1 })
    assert.equal((await customersOf(authUser.id)).length, 1)
    // A direct deletion is refused: the email is the confirmation, a session alone is not enough.
    const direct = await authRoute('/delete-user', { cookie, method: 'POST', body: {} })
    assert.equal(direct.status, 200)
    assert.equal(field(await direct.json(), 'message'), 'Verification email sent')
    assert.deepEqual(await authRows(authUser.id), { user: 1, session: 1, account: 1 })
    // The link opened without the session, with another visitor's session, or a wrong token.
    for (const call of [{}, { cookie: other.cookie }])
      assert.equal((await authRoute(deletionLink(token), call)).status, 404, JSON.stringify(call))
    assert.equal((await authRoute(deletionLink('not-a-token'), { cookie })).status, 404)
    assert.equal((await authRoute('/delete-user', { method: 'POST', body: {} })).status, 401)
    for (const id of [authUser.id, other.authUser.id]) {
      assert.deepEqual(await authRows(id), { user: 1, session: 1, account: 1 })
      assert.equal((await customersOf(id)).length, 1)
    }
    assert.ok(await meUser('customers', { cookie, origin: appURL }))
  }

  // confirmed deletion removes auth user, sessions and customer
  {
    const { authUser, cookie } = await signedInVisitor()
    const { token } = await requestDeletion(cookie, authUser.id)
    const confirmed = await authRoute(deletionLink(token), { cookie })
    assert.equal(confirmed.status, 302)
    assert.equal(confirmed.headers.get('location'), '/fr/compte/supprime')
    assert.ok(
      confirmed.headers
        .getSetCookie()
        .some((line) => line.startsWith('customer.session_token=') && /Max-Age=0/i.test(line)),
      'the session cookie is expired',
    )
    assert.deepEqual(await authRows(authUser.id), gone)
    assert.equal((await customersOf(authUser.id)).length, 0)
    // The old cookie authenticates nothing and recreates nothing.
    assert.equal(await meUser('customers', { cookie, origin: appURL }), null)
    assert.equal((await customersOf(authUser.id)).length, 0)
    // The link works once.
    assert.equal((await authRoute(deletionLink(token), { cookie })).status, 404)
  }

  // admin deletion of a customer removes the auth user
  {
    const email = `remover-${randomBytes(4).toString('hex')}@example.test`
    const admin = await payload.create({
      collection: 'users',
      data: {
        email,
        name: 'Administrateur',
        role: 'admin',
        password: randomBytes(24).toString('hex'),
      },
    })
    // An administrator whose session entered its code, deleting from the administration.
    const asAdmin = await createLocalReq(
      {
        user: Object.assign(
          { ...admin, collection: 'users' as const, hasTotp: true },
          { _strategy: 'totp' },
        ),
      },
      payload,
    )
    const deleteAsAdmin = async (authUserId: string) =>
      payload.delete({
        collection: 'customers',
        id: present((await customersOf(authUserId))[0]).id,
        req: asAdmin,
        overrideAccess: false,
      })
    const { authUser, cookie } = await signedInVisitor()
    // A deletion link the visitor asked for and never opened goes with the account.
    await requestDeletion(cookie, authUser.id)
    await deleteAsAdmin(authUser.id)
    assert.deepEqual(await authRows(authUser.id), gone)
    assert.equal(await pendingDeletions(authUser.id), 0)
    // The visitor's next request is anonymous: the customer is not recreated.
    assert.equal(await meUser('customers', { cookie, origin: appURL }), null)
    assert.equal((await customersOf(authUser.id)).length, 0)

    // Better Auth fails: Payload rolls the deletion back, and the next attempt finishes.
    const kept = await signedInVisitor()
    await arm(kept.authUser.id, 'auth-user')
    await assert.rejects(deleteAsAdmin(kept.authUser.id), /injected auth user failure/)
    assert.equal((await customersOf(kept.authUser.id)).length, 1, 'rolled back')
    assert.deepEqual(await authRows(kept.authUser.id), { user: 1, session: 1, account: 1 })
    await disarm(kept.authUser.id)
    await deleteAsAdmin(kept.authUser.id)
    assert.deepEqual(await authRows(kept.authUser.id), gone)
    assert.equal((await customersOf(kept.authUser.id)).length, 0)

    // An administrator removes a customer whose Better Auth user is already gone.
    const orphan = await signedInVisitor()
    await (await getAuth().$context).internalAdapter.deleteUser(orphan.authUser.id)
    await deleteAsAdmin(orphan.authUser.id)
    assert.equal((await customersOf(orphan.authUser.id)).length, 0)
  }

  // deletion resumes after a partial failure without looping
  {
    // Removing the customer fails before Better Auth deletes anything: the account stays whole,
    // the visitor is still signed in and confirms again from a new link.
    {
      const { authUser, cookie } = await signedInVisitor()
      const { token } = await requestDeletion(cookie, authUser.id)
      await arm(authUser.id, 'customers')
      const failed = await authRoute(deletionLink(token), { cookie })
      assert.equal(failed.status, 500)
      assert.equal(await pendingDeletions(authUser.id), 0, 'the link is used up')
      assert.deepEqual(await authRows(authUser.id), { user: 1, session: 1, account: 1 })
      assert.equal((await customersOf(authUser.id)).length, 1)
      assert.ok(await meUser('customers', { cookie, origin: appURL }), 'still signed in')
      await disarm(authUser.id)
      const again = await requestDeletion(cookie, authUser.id)
      assert.equal((await authRoute(deletionLink(again.token), { cookie })).status, 302)
      assert.deepEqual(await authRows(authUser.id), gone)
      assert.equal((await customersOf(authUser.id)).length, 0)
    }
    // The user goes, a customer recreated meanwhile cannot be removed: an orphan, swept later.
    {
      const { authUser, cookie } = await signedInVisitor()
      const { token } = await requestDeletion(cookie, authUser.id)
      await arm(authUser.id, 'after-user')
      const failed = await authRoute(deletionLink(token), { cookie })
      assert.equal(failed.status, 500)
      assert.deepEqual(await authRows(authUser.id), gone)
      assert.equal((await customersOf(authUser.id)).length, 1, 'an orphan is left')
      assert.equal(await meUser('customers', { cookie, origin: appURL }), null)
      assert.equal((await customersOf(authUser.id)).length, 1, 'and nothing adds to it')
      await disarm(authUser.id)
      // Too recent for the sweep at first; an hour later it goes.
      await sweepOrphans(payload)
      assert.equal((await customersOf(authUser.id)).length, 1)
      await backdate(authUser.id)
      await sweepOrphans(payload)
      assert.equal((await customersOf(authUser.id)).length, 0)
    }
    // The customer went first under the flag: its hook leaves Better Auth alone (no loop).
    {
      const { authUser } = await signedInVisitor()
      await payload.delete({
        collection: 'customers',
        where: { authUserId: { equals: authUser.id } },
        overrideAccess: true,
        context: { accountsDeleting: true },
      })
      assert.deepEqual(await authRows(authUser.id), { user: 1, session: 1, account: 1 })
      await deleteAccount(authUser.id, accountRecords(payload))
      assert.deepEqual(await authRows(authUser.id), gone)
      await deleteAccount(authUser.id, accountRecords(payload))
    }
  }

  // the orphan sweep removes old orphans and leaves fresh or valid customers alone
  {
    const valid = await signedInVisitor()
    await backdate(valid.authUser.id)
    const old = await signedInVisitor()
    await backdate(old.authUser.id)
    await (await getAuth().$context).internalAdapter.deleteUser(old.authUser.id)
    // A customer whose user is not there yet, or no longer: too recent to be judged.
    const fresh = await signedInVisitor()
    await (await getAuth().$context).internalAdapter.deleteUser(fresh.authUser.id)
    await sweepOrphans(payload)
    assert.equal((await customersOf(valid.authUser.id)).length, 1, 'valid kept')
    assert.deepEqual(await authRows(valid.authUser.id), { user: 1, session: 1, account: 1 })
    assert.equal((await customersOf(fresh.authUser.id)).length, 1, 'fresh kept')
    assert.equal((await customersOf(old.authUser.id)).length, 0, 'orphan removed')
    await sweepOrphans(payload)
    assert.equal((await customersOf(valid.authUser.id)).length, 1)
    // The task the module schedules, run by Payload's job runner.
    await backdate(fresh.authUser.id)
    const job = await payload.jobs.queue({
      task: 'accounts-orphan-sweep',
      queue: 'accounts',
      input: {},
    })
    await payload.jobs.runByID({ id: job.id })
    assert.equal((await customersOf(fresh.authUser.id)).length, 0)
    // Done, so Payload removed the job (it keeps only those that failed).
    assert.equal(
      (await payload.count({ collection: 'payload-jobs', where: { id: { equals: job.id } } }))
        .totalDocs,
      0,
    )
  }

  // the hourly sweep also purges expired sign-in links (they hold the address of someone who never
  // opened them) and rate limit rows no window still reads
  {
    // This script runs twice on the same database (payload-totp on, then off).
    const tag = randomBytes(4).toString('hex')
    await client.query(
      `INSERT INTO auth.verification (id, identifier, value, "expiresAt") VALUES
         ($1, 'magic-link:expired', '{"email":"gone@example.test"}', now() - interval '1 minute'),
         ($2, 'magic-link:live', '{"email":"live@example.test"}', now() + interval '10 minutes')`,
      [`expired-${tag}`, `live-${tag}`],
    )
    await client.query(
      `INSERT INTO auth."rateLimit" (id, key, count, "lastRequest") VALUES
         ($1, $1, 3, $3), ($2, $2, 1, $4)`,
      [`old-${tag}`, `recent-${tag}`, Date.now() - 2 * 3_600_000, Date.now() - 60_000],
    )
    await sweepOrphans(payload)
    const left = async (table: string) =>
      (
        await client.query<{ id: string }>(
          `SELECT id FROM auth.${table} WHERE id LIKE $1 ORDER BY id`,
          [`%-${tag}`],
        )
      ).rows.map((row) => row.id)
    assert.deepEqual(await left('verification'), [`live-${tag}`])
    assert.deepEqual(await left('"rateLimit"'), [`recent-${tag}`])
  }

  // an address Better Auth accepts but Payload's email validator would refuse still gets its
  // customer (a domain label ending with a hyphen passes Better Auth's check)
  {
    const unusual = {
      id: `unusual-${randomBytes(4).toString('hex')}`,
      email: 'a@sub-.example.test',
    }
    const customer = await ensureCustomer(unusual, payload)
    assert.equal(customer.email, unusual.email)
    await deleteCustomer(payload, unusual.id)
  }

  // the orphan sweep migration's down() keeps the site's other task slugs (not a fixed list), in
  // order, and only drops its own (rolled back)
  {
    const enumLabels = async (type: string) =>
      (
        await payload.db.drizzle.execute<{ label: string }>(
          sql.raw(
            `SELECT enumlabel AS label FROM pg_enum WHERE enumtypid = '"public"."${type}"'::regtype ORDER BY enumsortorder`,
          ),
        )
      ).rows.map((row) => row.label)
    const before = await enumLabels('enum_payload_jobs_task_slug')
    assert.ok(before.includes('accounts-orphan-sweep'))
    const transaction = present(await payload.db.beginTransaction())
    const session: unknown = Reflect.get(Object(payload.db.sessions), transaction)
    try {
      const db = Reflect.get(Object(present(session)), 'db') as typeof payload.db.drizzle
      await db.execute(
        sql.raw(`ALTER TYPE "public"."enum_payload_jobs_task_slug" ADD VALUE 'site-own-task';
          ALTER TYPE "public"."enum_payload_jobs_log_task_slug" ADD VALUE 'site-own-task';`),
      )
      await orphanSweepMigration.down({ db, payload, req: {} as never })
      for (const type of ['enum_payload_jobs_task_slug', 'enum_payload_jobs_log_task_slug']) {
        const labels = (
          await db.execute<{ label: string }>(
            sql.raw(
              `SELECT enumlabel AS label FROM pg_enum WHERE enumtypid = '"public"."${type}"'::regtype ORDER BY enumsortorder`,
            ),
          )
        ).rows.map((row) => row.label)
        assert.deepEqual(
          labels,
          [...before.filter((label) => label !== 'accounts-orphan-sweep'), 'site-own-task'],
          type,
        )
      }
    } finally {
      await payload.db.rollbackTransaction(transaction)
    }
    assert.deepEqual(await enumLabels('enum_payload_jobs_task_slug'), before, 'rolled back')
  }

  // Removing the module from a deployed site: the purge the removal guidance prints lets Payload's
  // generated narrowing of the task slug enums pass, with the sweep's next run queued (as in
  // production) and a failed run's log. Without it the cast fails. Rolled back.
  {
    const slugs = taskSlugs([accountsModule])
    assert.deepEqual(slugs, ['accounts-orphan-sweep'])
    /** The statements `payload migrate:create` writes when a task slug leaves the enums. */
    const narrow = async () => {
      for (const table of ['payload_jobs_log', 'payload_jobs']) {
        const type = `"public"."enum_${table}_task_slug"`
        const { rows } = await client.query<{ label: string }>(
          'SELECT enumlabel AS label FROM pg_enum WHERE enumtypid = $1::regtype ORDER BY enumsortorder',
          [type],
        )
        const kept = rows
          .map((row) => row.label)
          .filter((label) => !slugs.includes(label))
          .map((label) => `'${label}'`)
        await client.query(`
          ALTER TABLE "${table}" ALTER COLUMN "task_slug" SET DATA TYPE text;
          DROP TYPE ${type};
          CREATE TYPE ${type} AS ENUM(${kept.join(', ')});
          ALTER TABLE "${table}" ALTER COLUMN "task_slug" SET DATA TYPE ${type} USING "task_slug"::${type};`)
      }
    }
    await client.query('BEGIN')
    try {
      const queued = await client.query<{ id: number }>(
        `INSERT INTO payload_jobs (task_slug, queue, wait_until)
         VALUES ('accounts-orphan-sweep', 'accounts', now() + interval '1 hour'), (NULL, 'accounts', NULL)
         RETURNING id`,
      )
      await client.query(
        `INSERT INTO payload_jobs_log
           (_order, _parent_id, id, executed_at, completed_at, task_slug, task_i_d, state)
         VALUES (1, $1, 'log-1', now(), now(), 'accounts-orphan-sweep', '1', 'failed')`,
        [present(queued.rows[1]).id],
      )
      await client.query('SAVEPOINT unpurged')
      await assert.rejects(narrow(), /invalid input value for enum/, 'the cast fails unpurged')
      await client.query('ROLLBACK TO SAVEPOINT unpurged')
      for (const statement of jobPurgeStatements(slugs)) await client.query(statement)
      await narrow()
    } finally {
      await client.query('ROLLBACK')
    }
  }
  {
    // A site with a mobile app trusts its scheme, but an emailed link never returns to it: the
    // Expo plugin would hand the session to whichever app opens that scheme.
    const sent: string[] = []
    const withApp = betterAuth(
      getAuthOptions(
        {
          ...placeholderSenders,
          sendMagicLink: ({ email }) => {
            sent.push(email)
            return Promise.resolve()
          },
        },
        appURL,
        { mobileScheme: 'monapp' },
      ),
    )
    const ask = (body: Record<string, string>) =>
      withApp.handler(
        new Request(`${appURL}/api/auth/sign-in/magic-link`, {
          method: 'POST',
          headers: { Origin: appURL, 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'link-target@example.test', ...body }),
        }),
      )
    for (const field of ['callbackURL', 'newUserCallbackURL', 'errorCallbackURL'])
      assert.equal((await ask({ [field]: 'monapp://steal' })).status, 403, field)
    assert.deepEqual(sent, [])
    assert.equal((await ask({ callbackURL: '/fr/compte' })).status, 200)
    assert.deepEqual(sent, ['link-target@example.test'])
  }
  // per address (M2): 5 codes or links an hour from the first one, then a fresh window; 10 wrong
  // codes block the address an hour after the last one; rows hold a hash, never the address
  {
    const email = `limits-${randomBytes(4).toString('hex')}@example.test`
    const start = Date.now()
    const sends = []
    for (let send = 0; send < 6; send++) sends.push(await countSend(client, email, start + send))
    assert.deepEqual(sends, [true, true, true, true, true, false])
    assert.equal(await countSend(client, email, start + EMAIL_LIMITS.windowMs - 1), false)
    assert.equal(await countSend(client, email, start + EMAIL_LIMITS.windowMs), true)
    for (let failure = 0; failure < 9; failure++) await countFailure(client, email, start + failure)
    assert.equal(await codesBlocked(client, email, start + 9), false)
    await countFailure(client, email, start + 9)
    assert.equal(await codesBlocked(client, email, start + 10), true)
    assert.equal(await codesBlocked(client, email, start + 9 + EMAIL_LIMITS.windowMs - 1), true)
    assert.equal(await codesBlocked(client, email, start + 9 + EMAIL_LIMITS.windowMs), false)
    // A failure after the block starts a new count.
    await countFailure(client, email, start + 9 + EMAIL_LIMITS.windowMs)
    assert.equal(await codesBlocked(client, email, start + 10 + EMAIL_LIMITS.windowMs), false)
    // B4: wrong codes from many addresses add up for the whole site; the team is told once an hour.
    // The suite runs this file twice on one base, its hours made up: the site's count starts afresh.
    await client.query('DELETE FROM auth."rateLimit" WHERE key = $1', [SITE_FAILURES_KEY])
    const wave = start + 10 * EMAIL_LIMITS.windowMs
    const told: number[] = []
    for (let failure = 0; failure < FAILURE_ALERT_PER_HOUR + 5; failure++)
      await countFailure(client, `vague-${String(failure)}@example.test`, wave + failure, (count) =>
        told.push(count),
      )
    assert.deepEqual(told, [FAILURE_ALERT_PER_HOUR])
    const rows = await client.query<{ key: string }>(
      'SELECT key FROM auth."rateLimit" WHERE key = ANY($1)',
      [Object.values(emailLimitKeys(email))],
    )
    assert.equal(rows.rowCount, 2)
    assert.ok(!JSON.stringify(rows.rows).includes('limits-'))
    // Another address is counted apart.
    assert.equal(await countSend(client, `other-${email}`, start), true)
  }

  // a whole venue behind one wifi (CPT-031): 100 people on the same network address each get
  // their code and sign in with it, under the production limits
  {
    const tag = randomBytes(4).toString('hex')
    const network = `203.0.113.${1 + ((randomBytes(1)[0] ?? 0) % 254)}`
    await client.query('DELETE FROM auth."rateLimit" WHERE key = ANY($1)', [
      Object.values(networkLimitKeys(network)),
    ])
    const codes = new Map<string, string>()
    const venue = betterAuth({
      ...getAuthOptions(
        {
          ...placeholderSenders,
          sendSignInCode: ({ email, otp }) => {
            codes.set(email, otp)
            return Promise.resolve()
          },
        },
        appURL,
      ),
      // The limiters as they run in production.
      rateLimit: authRateLimit({ NODE_ENV: 'production' }),
    })
    const post = (path: string, body: Record<string, string>) =>
      venue.handler(
        new Request(`${appURL}/api/auth${path}`, {
          method: 'POST',
          headers: { Origin: appURL, 'Content-Type': 'application/json', 'X-Real-IP': network },
          body: JSON.stringify(body),
        }),
      )
    const people = Array.from({ length: 100 }, (_, i) => `venue-${tag}-${i}@example.test`)
    try {
      for (const email of people) {
        const asked = await post('/email-otp/send-verification-otp', { email, type: 'sign-in' })
        assert.equal(asked.status, 200, `code demandé par ${email}`)
      }
      assert.equal(codes.size, 100, 'cent codes envoyés')
      for (const email of people) {
        const signedIn = await post('/sign-in/email-otp', { email, otp: present(codes.get(email)) })
        assert.equal(signedIn.status, 200, `connexion de ${email}`)
      }
      // The address keeps a limit of its own: once spent, a 101st person waits for the next hour.
      await client.query(`UPDATE auth."rateLimit" SET count = $2 WHERE key = $1`, [
        networkLimitKeys(network).send,
        NETWORK_LIMITS.sendsPerWindow,
      ])
      const refused = await post('/email-otp/send-verification-otp', {
        email: `venue-${tag}-late@example.test`,
        type: 'sign-in',
      })
      assert.equal(refused.status, 429)
      assert.equal(codes.size, 100, 'aucun code de plus')
    } finally {
      await client.query(`DELETE FROM auth."user" WHERE email LIKE $1`, [`venue-${tag}-%`])
    }
  }
  // per network address (CPT-031): 300 codes or links and 600 tries an hour from the first one,
  // then a fresh window; another address is counted apart; rows hold a hash, never the address
  {
    const network = `198.51.100.${1 + ((randomBytes(1)[0] ?? 0) % 254)}`
    const keys = networkLimitKeys(network)
    await client.query('DELETE FROM auth."rateLimit" WHERE key = ANY($1)', [Object.values(keys)])
    const start = Date.now()
    for (const [path, max] of [
      ['send', NETWORK_LIMITS.sendsPerWindow],
      ['verify', NETWORK_LIMITS.checksPerWindow],
    ] as const) {
      for (let request = 0; request < max; request++)
        assert.equal(await countNetwork(client, network, path, start + request), true, path)
      assert.equal(await countNetwork(client, network, path, start + max), false, path)
      assert.equal(
        await countNetwork(client, network, path, start + NETWORK_LIMITS.windowMs - 1),
        false,
      )
      assert.equal(await countNetwork(client, network, path, start + NETWORK_LIMITS.windowMs), true)
    }
    assert.equal(await countNetwork(client, `${network}0`, 'send', start), true)
    const rows = await client.query<{ key: string }>(
      'SELECT key FROM auth."rateLimit" WHERE key = ANY($1)',
      [Object.values(keys)],
    )
    assert.equal(rows.rowCount, 2)
    assert.ok(!JSON.stringify(rows.rows).includes(network))
  }

  // an account name longer than 80 characters or with control characters is refused (M2)
  {
    const { cookie, authUser } = await visitor()
    const rename = (name: unknown) =>
      getAuth().handler(
        new Request(`${appURL}/api/auth/update-user`, {
          method: 'POST',
          headers: { Origin: appURL, 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ name }),
        }),
      )
    assert.equal((await rename('x'.repeat(81))).status, 400)
    assert.equal((await rename('Ada\u0007')).status, 400)
    const stored = async () =>
      (
        await client.query<{ name: string }>('SELECT name FROM auth."user" WHERE id = $1', [
          authUser.id,
        ])
      ).rows[0]?.name
    assert.equal(await stored(), '')
    assert.equal((await rename('x'.repeat(80))).status, 200)
    assert.equal(await stored(), 'x'.repeat(80))
  }

  // Google sign-in (272, CPT-071 to CPT-074): the callback, with Google's token endpoint faked.
  // Only the id token matters: the site reads who signed in from it.
  {
    const jwt = (claims: Record<string, unknown>) => {
      const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
      return `${part({ alg: 'RS256', typ: 'JWT' })}.${part(claims)}.sig`
    }
    const cookieHeader = (response: Response) =>
      response.headers
        .getSetCookie()
        .map((line) => present(line.split(';')[0]))
        .join('; ')
    /** Starts a Google sign-in: Better Auth's state cookie and the `state` Google would echo. */
    const startGoogle = async () => {
      const started = await authRoute('/sign-in/social', {
        method: 'POST',
        body: {
          provider: 'google',
          callbackURL: '/fr/compte',
          errorCallbackURL: googleErrorCallback('fr', '/fr/compte'),
        },
      })
      assert.equal(started.status, 200)
      const { url } = (await started.json()) as { url: string }
      const google = new URL(url)
      assert.equal(google.origin, 'https://accounts.google.com')
      assert.equal(google.searchParams.get('redirect_uri'), `${appURL}/api/auth/callback/google`)
      assert.equal(google.searchParams.get('prompt'), 'select_account')
      return { cookie: cookieHeader(started), state: present(google.searchParams.get('state')) }
    }
    /** A whole round: start, then Google's callback with this profile in the id token. */
    const googleRound = async (profile: Record<string, unknown>) => {
      const { cookie, state } = await startGoogle()
      const realFetch = globalThis.fetch
      globalThis.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input)
        if (!url.startsWith('https://oauth2.googleapis.com/token')) return realFetch(input, init)
        return Promise.resolve(
          Response.json({
            access_token: 'google-access',
            refresh_token: 'google-refresh',
            id_token: jwt({
              iss: 'https://accounts.google.com',
              aud: 'test-google-id',
              ...profile,
            }),
            token_type: 'Bearer',
            expires_in: 3600,
            scope: 'openid email profile',
          }),
        )
      }
      try {
        return await authRoute(`/callback/google?code=c&state=${state}`, { cookie })
      } finally {
        globalThis.fetch = realFetch
      }
    }
    const location = (response: Response) =>
      new URL(present(response.headers.get('location')), appURL)
    const failedBack = (response: Response) => {
      assert.equal(response.status, 302)
      const back = location(response)
      assert.equal(back.pathname, '/fr/compte/connexion')
      assert.equal(back.searchParams.get('echec'), 'google')
      assert.ok(back.searchParams.get('error'), 'Better Auth says why')
    }
    const usersWith = async (email: string) =>
      (
        await client.query<{ id: string; name: string; image: string | null }>(
          'SELECT id, name, image FROM auth."user" WHERE lower(email) = lower($1)',
          [email],
        )
      ).rows
    const googleAccounts = async (userId: string) =>
      (
        await client.query<{
          accountId: string
          accessToken: string | null
          refreshToken: string | null
          idToken: string | null
        }>(
          `SELECT "accountId", "accessToken", "refreshToken", "idToken" FROM auth.account
           WHERE "userId" = $1 AND "providerId" = 'google'`,
          [userId],
        )
      ).rows
    const someone = () => `google-${randomBytes(4).toString('hex')}@example.test`
    const sub = () => `g-${randomBytes(6).toString('hex')}`

    // A first Google sign-in opens an account: without the name, the picture or the tokens.
    {
      const email = someone()
      const id = sub()
      const response = await googleRound({
        sub: id,
        email,
        email_verified: true,
        name: 'Ada',
        picture: 'https://example.test/ada.png',
      })
      assert.equal(response.status, 302)
      assert.equal(location(response).pathname, '/fr/compte')
      assert.ok(response.headers.getSetCookie().some((line) => line.includes('session_token=')))
      const [user, ...others] = await usersWith(email)
      assert.equal(others.length, 0)
      assert.equal(present(user).name, '')
      assert.equal(present(user).image, null)
      assert.deepEqual(await googleAccounts(present(user).id), [
        { accountId: id, accessToken: null, refreshToken: null, idToken: null },
      ])
      // Signed in as with a code: the session Google gave opens the visitor's own account.
      assert.ok(await meUser('customers', { cookie: cookieHeader(response), origin: appURL }))

      // A second sign-in adds no row and keeps the tokens blank.
      const again = await googleRound({ sub: id, email, email_verified: true, name: 'Ada' })
      assert.equal(again.status, 302)
      assert.deepEqual(await googleAccounts(present(user).id), [
        { accountId: id, accessToken: null, refreshToken: null, idToken: null },
      ])
    }

    // CPT-072: joins the account of the same address, whatever its case, by its identifier.
    {
      const { authUser, cookie } = await visitor()
      assert.deepEqual(await signInMethods(new Headers({ cookie })), ['email'])
      const [local, domain] = authUser.email.split('@')
      const response = await googleRound({
        sub: sub(),
        email: `${present(local).toUpperCase()}@${present(domain)}`,
        email_verified: true,
        name: 'Ada',
        picture: 'https://example.test/ada.png',
      })
      assert.equal(response.status, 302)
      assert.equal(location(response).pathname, '/fr/compte')
      const users = await usersWith(authUser.email)
      assert.deepEqual(
        users.map((user) => user.id),
        [authUser.id],
      )
      assert.equal(present(users[0]).name, authUser.name)
      assert.equal(present(users[0]).image, null)
      assert.equal((await googleAccounts(authUser.id)).length, 1)
      assert.deepEqual(await signInMethods(new Headers({ cookie })), ['email', 'google'])
    }

    // CPT-072: an address Google did not verify opens nothing.
    {
      const email = someone()
      failedBack(await googleRound({ sub: sub(), email, email_verified: false }))
      assert.equal((await usersWith(email)).length, 0)
    }

    // CPT-072: nor does it join an existing account.
    {
      const { authUser } = await visitor()
      failedBack(await googleRound({ sub: sub(), email: authUser.email, email_verified: false }))
      assert.equal((await googleAccounts(authUser.id)).length, 0)
    }

    // CPT-071: a sign-in cancelled at Google comes back to the sign-in page, which tells it.
    {
      const { cookie, state } = await startGoogle()
      failedBack(await authRoute(`/callback/google?error=access_denied&state=${state}`, { cookie }))
    }

    // CPT-075: deleting the account takes its Google sign-in with it (the auth schema's cascade).
    {
      const { authUser } = await visitor()
      await googleRound({ sub: sub(), email: authUser.email, email_verified: true })
      assert.equal((await googleAccounts(authUser.id)).length, 1)
      await deleteAuthUser(getAuth(), authUser.id)
      const left = await client.query('SELECT 1 FROM auth.account WHERE "userId" = $1', [
        authUser.id,
      ])
      assert.equal(left.rowCount, 0)
    }

    // Sign-in with Apple (CPT-071 to CPT-074): Apple answers by a form posted from its own origin.
    const codes = new Map<string, string>()
    const linked: { from: string; to: string }[] = []
    const relayAuth = createAuth(
      {
        ...placeholderSenders,
        sendSignInCode: ({ email, otp }) => {
          codes.set(email.toLowerCase(), otp)
          return Promise.resolve()
        },
        afterRelayLinked: (link) => {
          linked.push(link)
          return Promise.resolve()
        },
      },
      appURL,
    )
    const appleCall = (path: string, call: Call & { form?: Record<string, string> } = {}) => {
      const headers = new Headers({ origin: call.origin ?? appURL })
      if (call.cookie) headers.set('cookie', call.cookie)
      let body: string | undefined
      if (call.form) {
        headers.set('content-type', 'application/x-www-form-urlencoded')
        body = new URLSearchParams(call.form).toString()
      } else if (call.body !== undefined) {
        headers.set('content-type', 'application/json')
        body = JSON.stringify(call.body)
      }
      return relayAuth.handler(
        new Request(`${appURL}/api/auth${path}`, {
          method: call.method ?? 'GET',
          headers,
          ...(body === undefined ? {} : { body }),
        }),
      )
    }
    const appleRound = async (profile: Record<string, unknown>) => {
      const started = await appleCall('/sign-in/social', {
        method: 'POST',
        body: {
          provider: 'apple',
          callbackURL: '/fr/compte',
          newUserCallbackURL: '/fr/compte?relais=apple',
          errorCallbackURL: '/fr/compte/connexion?echec=apple',
        },
      })
      assert.equal(started.status, 200)
      const { url } = (await started.json()) as { url: string }
      const authorize = new URL(url)
      assert.equal(authorize.origin, 'https://appleid.apple.com')
      assert.equal(authorize.searchParams.get('response_mode'), 'form_post')
      assert.equal(authorize.searchParams.get('redirect_uri'), `${appURL}/api/auth/callback/apple`)
      const state = present(authorize.searchParams.get('state'))
      const cookie = cookieHeader(started)
      // Apple's page posts back, cross-site: no cookie of the site comes with it.
      const posted = await appleCall('/callback/apple', {
        method: 'POST',
        origin: 'https://appleid.apple.com',
        form: { code: 'c', state },
      })
      assert.equal(posted.status, 302)
      const back = location(posted)
      assert.equal(back.pathname, '/api/auth/callback/apple')
      const realFetch = globalThis.fetch
      globalThis.fetch = (input, init) => {
        const target = input instanceof Request ? input.url : String(input)
        if (!target.startsWith('https://appleid.apple.com/auth/token'))
          return realFetch(input, init)
        return Promise.resolve(
          Response.json({
            access_token: 'apple-access',
            refresh_token: 'apple-refresh',
            id_token: jwt({
              iss: 'https://appleid.apple.com',
              aud: 'com.example.test',
              ...profile,
            }),
            token_type: 'Bearer',
            expires_in: 3600,
          }),
        )
      }
      try {
        return await appleCall(`/callback/apple${back.search}`, { cookie })
      } finally {
        globalThis.fetch = realFetch
      }
    }
    const appleAccounts = async (userId: string) =>
      (
        await client.query<{ accountId: string; accessToken: string | null }>(
          `SELECT "accountId", "accessToken" FROM auth.account
           WHERE "userId" = $1 AND "providerId" = 'apple'`,
          [userId],
        )
      ).rows

    // A verified address, given as text by Apple: an account opens, with no name and no tokens.
    {
      const email = someone()
      const response = await appleRound({ sub: sub(), email, email_verified: 'true' })
      assert.equal(response.status, 302)
      assert.equal(location(response).pathname, '/fr/compte')
      const [user] = await usersWith(email)
      assert.equal(present(user).name, '')
      assert.deepEqual(
        (await appleAccounts(present(user).id)).map((row) => row.accessToken),
        [null],
      )
    }

    // CPT-072: an address Apple did not verify opens nothing.
    {
      const email = someone()
      const response = await appleRound({ sub: sub(), email, email_verified: 'false' })
      assert.equal(response.status, 302)
      assert.equal(location(response).searchParams.get('echec'), 'apple')
      assert.equal((await usersWith(email)).length, 0)
    }

    // CPT-073: a relay address finds the account of the real one, once, by a code sent there.
    {
      const { authUser: real } = await visitor()
      const relay = `${randomBytes(4).toString('hex')}@privaterelay.appleid.com`
      const appleId = sub()
      const response = await appleRound({ sub: appleId, email: relay, email_verified: 'true' })
      assert.equal(location(response).search, '?relais=apple')
      const relayCookie = cookieHeader(response)
      const [relayUser] = await usersWith(relay)

      // Not a relay address, nor another account: refused.
      const { cookie: other } = await visitor()
      assert.equal(
        (
          await appleCall('/apple-relay/send-code', {
            method: 'POST',
            cookie: other,
            body: { email: real.email },
          })
        ).status,
        403,
      )
      assert.equal(
        (
          await appleCall('/apple-relay/send-code', {
            method: 'POST',
            cookie: relayCookie,
            body: { email: `x${relay}` },
          })
        ).status,
        400,
      )

      const sent = await appleCall('/apple-relay/send-code', {
        method: 'POST',
        cookie: relayCookie,
        body: { email: real.email },
      })
      assert.equal(sent.status, 200)
      const code = present(codes.get(real.email.toLowerCase()))
      const wrong = await appleCall('/apple-relay/link', {
        method: 'POST',
        cookie: relayCookie,
        body: { email: real.email, otp: code === '000000' ? '111111' : '000000' },
      })
      assert.equal(wrong.status, 400)
      assert.equal((await appleAccounts(present(relayUser).id)).length, 1, 'nothing moved')

      const joined = await appleCall('/apple-relay/link', {
        method: 'POST',
        cookie: relayCookie,
        body: { email: real.email, otp: code },
      })
      assert.equal(joined.status, 200)
      // Apple now leads to the account of the real address; the relay account is gone.
      assert.deepEqual(
        (await appleAccounts(real.id)).map((row) => row.accountId),
        [appleId],
      )
      assert.equal((await usersWith(relay)).length, 0)
      assert.deepEqual(linked, [{ from: present(relayUser).id, to: real.id }])
      // Signed in as the real account.
      const session = await relayAuth.api.getSession({
        headers: new Headers({ cookie: cookieHeader(joined) }),
      })
      assert.equal(session?.user.id, real.id)
      // The next Apple sign-in goes straight there.
      const again = await appleRound({ sub: appleId, email: relay, email_verified: 'true' })
      assert.equal(location(again).pathname, '/fr/compte')
      assert.equal(location(again).search, '')
    }

    // CPT-071: the app's native sheets hand an id token, checked against the provider's keys.
    {
      const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
      const jwk = {
        ...rsa.publicKey.export({ format: 'jwk' }),
        kid: 'test-key',
        alg: 'RS256',
        use: 'sig',
      }
      const signed = (claims: Record<string, unknown>) => {
        const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
        const head = `${part({ alg: 'RS256', kid: 'test-key', typ: 'JWT' })}.${part(claims)}`
        const signature = createSign('RSA-SHA256').update(head).sign(rsa.privateKey)
        return `${head}.${signature.toString('base64url')}`
      }
      const now = Math.floor(Date.now() / 1000)
      const withKeys = async <T>(call: () => Promise<T>) => {
        const realFetch = globalThis.fetch
        globalThis.fetch = (input, init) => {
          const target = input instanceof Request ? input.url : String(input)
          if (
            target.startsWith('https://appleid.apple.com/auth/keys') ||
            target.startsWith('https://www.googleapis.com/oauth2/v3/certs')
          )
            return Promise.resolve(Response.json({ keys: [jwk] }))
          return realFetch(input, init)
        }
        try {
          return await call()
        } finally {
          globalThis.fetch = realFetch
        }
      }
      const native = (provider: string, token: string, nonce?: string) =>
        withKeys(() =>
          appleCall('/sign-in/social', {
            method: 'POST',
            body: { provider, idToken: { token, ...(nonce ? { nonce } : {}) } },
          }),
        )
      const appleToken = (claims: Record<string, unknown>) =>
        signed({
          iss: 'https://appleid.apple.com',
          aud: 'com.example.app',
          iat: now,
          exp: now + 600,
          ...claims,
        })

      // Apple on the iPhone: the nonce the app drew, hashed by Apple; a relay address is asked once.
      const raw = randomBytes(16).toString('hex')
      const hashed = createHash('sha256').update(raw).digest('hex')
      const relay = `${randomBytes(4).toString('hex')}@privaterelay.appleid.com`
      const appleId = sub()
      const token = appleToken({
        sub: appleId,
        email: relay,
        email_verified: 'true',
        nonce: hashed,
      })
      const accepted = await native('apple', token, raw)
      assert.equal(accepted.status, 200)
      const cookie = cookieHeader(accepted)
      assert.equal((await usersWith(relay)).length, 1)
      const pending = await appleCall('/apple-relay/pending', { cookie })
      assert.deepEqual(await pending.json(), { pending: true })
      // Another account: no question.
      const { cookie: other } = await visitor()
      assert.deepEqual(await (await appleCall('/apple-relay/pending', { cookie: other })).json(), {
        pending: false,
      })

      // Refused: a token for another app, another nonce, an unverified address.
      const email = someone()
      assert.equal(
        (
          await native(
            'apple',
            appleToken({
              sub: sub(),
              email,
              email_verified: 'true',
              aud: 'com.other',
              nonce: hashed,
            }),
            raw,
          )
        ).status,
        401,
      )
      assert.equal(
        (
          await native(
            'apple',
            appleToken({ sub: sub(), email, email_verified: 'true', nonce: hashed }),
            'another',
          )
        ).status,
        401,
      )
      assert.notEqual(
        (
          await native(
            'apple',
            appleToken({ sub: sub(), email, email_verified: 'false', nonce: hashed }),
            raw,
          )
        ).status,
        200,
      )
      assert.equal((await usersWith(email)).length, 0)

      // Google on the phone: a token made for the site's iOS client joins the account of its address.
      const { authUser } = await visitor()
      const googleToken = signed({
        iss: 'https://accounts.google.com',
        aud: 'test-google-ios',
        iat: now,
        exp: now + 600,
        sub: sub(),
        email: authUser.email,
        email_verified: true,
      })
      assert.equal((await native('google', googleToken)).status, 200)
      assert.deepEqual(
        (await usersWith(authUser.email)).map((user) => user.id),
        [authUser.id],
      )
      const forOther = signed({
        iss: 'https://accounts.google.com',
        aud: 'someone-else',
        iat: now,
        exp: now + 600,
        sub: sub(),
        email: someone(),
        email_verified: true,
      })
      assert.equal((await native('google', forOther)).status, 401)
    }
  }

  // Passkeys (K4, CPT-100, CPT-101, CPT-103): a site that opens them, with its code by email.
  {
    const sent: string[] = []
    const granted = new Set<string>()
    const told: { kind: string; notice: boolean }[] = []
    const withPasskeys = createAuth(
      {
        ...placeholderSenders,
        securityEventTold: (event) => {
          told.push({ kind: event.kind, notice: event.notice })
          return Promise.resolve()
        },
        passkeys: {
          recent: (openedAt, now) => now.getTime() - new Date(openedAt).getTime() < 600_000,
          nameOf: () => 'iPhone',
          sendCode: (user) => {
            sent.push(user.email)
            return Promise.resolve()
          },
          check: (_id, code) => Promise.resolve(code === '123456' ? 'ok' : 'wrong'),
          grant: (id, sessionId) => {
            granted.add(`${id}:${sessionId}`)
            return Promise.resolve()
          },
          held: (id, sessionId) => Promise.resolve(granted.has(`${id}:${sessionId}`)),
        },
      },
      appURL,
      { methods: ['email-code', 'passkey'], siteName: 'Site' },
    )
    const context = await withPasskeys.$context
    const signedIn = async (openedMinutesAgo: number) => {
      const email = `passkey-${randomBytes(4).toString('hex')}@example.test`
      const user = await context.internalAdapter.createUser(
        { email, name: '', emailVerified: true },
        { method: 'email-otp' },
      )
      const session = await context.internalAdapter.createSession(user.id)
      await client.query(
        `UPDATE auth.session SET "createdAt" = now() - make_interval(mins => $2) WHERE token = $1`,
        [session.token, openedMinutesAgo],
      )
      const signature = await makeSignature(session.token, context.secret)
      return {
        user,
        cookie: `${context.authCookies.sessionToken.name}=${session.token}.${signature}`,
      }
    }
    const call = (path: string, cookie?: string, body?: unknown) =>
      withPasskeys.handler(
        new Request(`${appURL}/api/auth${path}`, {
          method: body === undefined ? 'GET' : 'POST',
          headers: {
            origin: appURL,
            ...(cookie ? { cookie } : {}),
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      )
    const register = '/passkey/generate-register-options'

    // CPT-100: no passkey without an account.
    assert.equal((await call(register)).status, 401, 'no session, no passkey')

    // CPT-101: signed in a minute ago, the sheet opens at once, on this site's domain.
    const recent = await signedIn(1)
    assert.deepEqual(await (await call('/account/passkeys/code', recent.cookie, {})).json(), {
      needed: false,
    })
    const options = await call(register, recent.cookie)
    assert.equal(options.status, 200)
    const rp: unknown = Reflect.get(Object(await options.json()), 'rp')
    assert.deepEqual(rp, { name: 'Site', id: new URL(appURL).hostname })

    // Signed in an hour ago: the sheet waits for the code, typed right, for this session only.
    const late = await signedIn(60)
    const refused = await call(register, late.cookie)
    assert.equal(refused.status, 403)
    assert.equal(Reflect.get(Object(await refused.json()), 'code'), 'RECENT_SIGN_IN_REQUIRED')
    assert.deepEqual(await (await call('/account/passkeys/code', late.cookie, {})).json(), {
      needed: true,
    })
    assert.deepEqual(sent, [late.user.email])
    const wrong = await call('/account/passkeys/confirm', late.cookie, { code: '000000' })
    assert.equal(wrong.status, 403)
    assert.equal(Reflect.get(Object(await wrong.json()), 'code'), 'WRONG_CODE')
    assert.equal((await call(register, late.cookie)).status, 403, 'a wrong code opens nothing')
    assert.equal(
      (await call('/account/passkeys/confirm', late.cookie, { code: '123 456' })).status,
      200,
    )
    assert.equal((await call(register, late.cookie)).status, 200, 'the code typed opens the sheet')
    const other = await signedIn(60)
    assert.equal((await call(register, other.cookie)).status, 403, 'another account stays closed')

    // CPT-103: the passkeys of the account, with when each served; another's never shows.
    await client.query(
      `INSERT INTO auth.passkey (id, name, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp", "createdAt", "lastUsedAt")
       VALUES ($1, 'iPhone', 'key', $2, $3, 0, 'multiDevice', true, now() - interval '2 days', now()),
              ($4, 'Mac', 'key', $5, $6, 0, 'singleDevice', false, now(), NULL)`,
      [
        `pk-${randomBytes(4).toString('hex')}`,
        late.user.id,
        `cred-${randomBytes(4).toString('hex')}`,
        `pk-${randomBytes(4).toString('hex')}`,
        other.user.id,
        `cred-${randomBytes(4).toString('hex')}`,
      ],
    )
    const listed: unknown = await (await call('/account/passkeys', late.cookie)).json()
    const rows = Reflect.get(Object(listed), 'passkeys') as {
      id: string
      name: string
      lastUsedAt: string | null
    }[]
    assert.deepEqual(
      rows.map((row) => [row.name, row.lastUsedAt !== null]),
      [['iPhone', true]],
    )

    // CPT-104: removing a passkey goes to the journal, without a notice; adding one is told.
    const removed = await call('/passkey/delete-passkey', late.cookie, { id: rows[0]?.id })
    assert.equal(removed.status, 200)
    assert.deepEqual(told.at(-1), { kind: 'passkey.removed', notice: false })
    const gone = await client.query('SELECT 1 FROM auth.passkey WHERE "userId" = $1', [
      late.user.id,
    ])
    assert.equal(gone.rowCount, 0)
    // CPT-010: a passkey goes with its account.
    await context.internalAdapter.deleteUser(other.user.id)
    const cascaded = await client.query('SELECT 1 FROM auth.passkey WHERE "userId" = $1', [
      other.user.id,
    ])
    assert.equal(cascaded.rowCount, 0)
  }

  console.log(
    'Comptes : schéma auth migré, clients reliés aux sessions Better Auth, suppression, connexion Google.',
  )
} finally {
  await client.query('DROP SCHEMA IF EXISTS test_faults CASCADE')
  await client.end()
  await closeAuth()
  await payload.destroy()
}
