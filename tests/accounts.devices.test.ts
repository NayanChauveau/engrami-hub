// Sessions, devices and the security journal (connexion pour 5 ans, doc 71, série K3): CPT-102 (the
// length of a session follows its client, and slides), CPT-103 (Mon compte › Appareils: the live
// sessions of the account, never an address), CPT-104 (closing one session, or all, only the
// account's own, at once), and the journal of security events with the notices it asks for
// (CPT-101, CPT-107).
import assert from 'node:assert/strict'
import {
  passkeyName,
  recentSignIn,
  RECENT_SIGN_IN_SECONDS,
} from '../src/modules/accounts/application/passkeys'
import { test } from 'node:test'
import {
  DEFAULT_SESSION_DAYS,
  SESSION_UPDATE_AGE_SECONDS,
  clientOf,
  deviceLabel,
  sessionDurations,
  sessionPolicy,
} from '../src/modules/accounts/application/session-policy'
import {
  NOTICE_KINDS,
  SECURITY_EVENT_RETENTION_DAYS,
  isAccountSecurityExtension,
  tellSecurityEvent,
  type SecurityEvent,
} from '../src/modules/accounts/application/security-events'
import {
  SESSION_FIELDS,
  closeAllSessionRows,
  closeSessionRow,
  identityLinked,
  liveSessionRows,
  purgeSecurityEvents,
  recordSecurityEvent,
  refusedSignInOf,
  securityEventRows,
  sessionHooks,
  signInMethodOf,
  slidSession,
  type DevicesAdapter,
} from '../src/modules/accounts/adapters/better-auth/devices'
import {
  getAuthOptions,
  placeholderSenders,
} from '../src/modules/accounts/adapters/better-auth/auth'

const now = new Date('2027-03-01T10:00:00.000Z')
const day = 24 * 60 * 60 * 1000
const policy = sessionPolicy({ app: 90, web: 30 }, { mobileScheme: 'atelier', appName: 'Atelier' })

const headers = (entries: Record<string, string>) => new Headers(entries)

/** An adapter that keeps its rows in memory and its calls, as Better Auth's is called. */
function memoryAdapter(rows: Record<string, Record<string, unknown>[]> = {}) {
  const calls: { method: string; model: string; where?: unknown; data?: unknown }[] = []
  const tables = (model: string) => (rows[model] ??= [])
  const matches = (row: Record<string, unknown>, where: readonly WhereClause[] = []) =>
    where.every((clause) => {
      const value = row[clause.field]
      if (clause.operator === 'lt') return value instanceof Date && value < (clause.value as Date)
      if (clause.operator === 'gt') return value instanceof Date && value > (clause.value as Date)
      if (clause.operator === 'ne') return value !== clause.value
      return value === clause.value
    })
  const adapter: DevicesAdapter = {
    findMany: ({ model, where }) => {
      calls.push({ method: 'findMany', model, where })
      return Promise.resolve(tables(model).filter((row) => matches(row, where)) as never)
    },
    create: ({ model, data }) => {
      calls.push({ method: 'create', model, data })
      tables(model).push(data)
      return Promise.resolve(data as never)
    },
    deleteMany: ({ model, where }) => {
      calls.push({ method: 'deleteMany', model, where })
      const kept = tables(model).filter((row) => !matches(row, where))
      const gone = tables(model).length - kept.length
      rows[model] = kept
      return Promise.resolve(gone)
    },
  }
  return { adapter, calls, rows }
}
/** The ids of a model's rows (a function: an assertion does not narrow its argument). */
const idsOf = (rows: Record<string, Record<string, unknown>[]>, model: string) =>
  (rows[model] ?? []).map((row) => row['id'])

interface WhereClause {
  field: string
  operator?: string
  value: unknown
}

const session = (over: Record<string, unknown>) => ({
  id: 's1',
  userId: 'u1',
  token: 'secret-token',
  client: 'web',
  device: 'Mac · Safari',
  ipAddress: null,
  createdAt: new Date(now.getTime() - 3 * day),
  updatedAt: new Date(now.getTime() - 2 * day),
  expiresAt: new Date(now.getTime() + 20 * day),
  ...over,
})

void test('CPT-102 : sans réglage, les sessions durent ce qu’elles duraient (7 jours), et le réglage borne ses chiffres', () => {
  assert.deepEqual(sessionDurations(undefined), DEFAULT_SESSION_DAYS)
  assert.deepEqual(DEFAULT_SESSION_DAYS, { app: 7, web: 7 })
  assert.deepEqual(sessionDurations({ app: 90 }), { app: 90, web: 7 })
  assert.deepEqual(sessionDurations({ app: 90, web: 30 }), { app: 90, web: 30 })
  assert.equal(SESSION_UPDATE_AGE_SECONDS, 24 * 60 * 60)
  // La plus longue des deux est celle de Better Auth (le cookie à la création).
  assert.equal(policy.longestSeconds, 90 * 24 * 60 * 60)
})

void test('CPT-102 : la session de l’app dure 90 jours, celle du site 30, comptés depuis la connexion', () => {
  assert.deepEqual(policy.endFor('app', now), new Date(now.getTime() + 90 * day))
  assert.deepEqual(policy.endFor('web', now), new Date(now.getTime() + 30 * day))
})

void test('CPT-102 : l’app se reconnaît à son origine (plugin Expo), tout le reste est le site', () => {
  assert.equal(clientOf(headers({ 'expo-origin': 'atelier://' }), 'atelier'), 'app')
  assert.equal(clientOf(headers({ origin: 'atelier://' }), 'atelier'), 'app')
  assert.equal(clientOf(headers({ origin: 'atelierpreprod://' }), 'atelier'), 'web')
  assert.equal(clientOf(headers({ origin: 'https://atelier.fr' }), 'atelier'), 'web')
  assert.equal(clientOf(headers({}), 'atelier'), 'web')
  // Un site sans app : tout est le site, même une origine en forme d’app.
  assert.equal(clientOf(headers({ 'expo-origin': 'atelier://' }), undefined), 'web')
})

void test('CPT-103 : le libellé court de l’appareil, tiré de l’agent du navigateur, sans version ni adresse', () => {
  const safariMac =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15'
  const chromeWindows =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
  const firefoxLinux = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'
  const safariIphone =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1'
  const chromeAndroid =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
  const edge =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
  const ipad =
    'Mozilla/5.0 (iPad; CPU OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1'
  assert.equal(deviceLabel(safariMac, 'web', 'Atelier'), 'Mac · Safari')
  assert.equal(deviceLabel(chromeWindows, 'web', 'Atelier'), 'Windows · Chrome')
  assert.equal(deviceLabel(firefoxLinux, 'web', 'Atelier'), 'Linux · Firefox')
  assert.equal(deviceLabel(safariIphone, 'web', 'Atelier'), 'iPhone · Safari')
  assert.equal(deviceLabel(chromeAndroid, 'web', 'Atelier'), 'Android · Chrome')
  assert.equal(deviceLabel(edge, 'web', 'Atelier'), 'Windows · Edge')
  assert.equal(deviceLabel(ipad, 'web', 'Atelier'), 'iPad · Safari')
  // L’app : son nom à la place du navigateur (React Native dit CFNetwork et Darwin, ou okhttp).
  assert.equal(
    deviceLabel('Atelier/42 CFNetwork/1568.200.51 Darwin/24.1.0', 'app', 'Atelier'),
    'iPhone · app Atelier',
  )
  assert.equal(deviceLabel('okhttp/4.12.0', 'app', 'Atelier'), 'Android · app Atelier')
  assert.equal(deviceLabel(safariIphone, 'app', 'Atelier'), 'iPhone · app Atelier')
  // Rien de lisible : un libellé neutre, jamais vide.
  assert.equal(deviceLabel('', 'web', 'Atelier'), 'Navigateur')
  assert.equal(deviceLabel(null, 'app', 'Atelier'), 'app Atelier')
  // Jamais plus long qu’un libellé : un agent fabriqué ne remplit pas la liste.
  assert.ok(deviceLabel('x'.repeat(5000), 'web', 'Atelier').length <= 60)
})

void test('CPT-102, CPT-103 : la session créée reçoit son client, son appareil, sa durée, et ne garde pas l’adresse réseau', async () => {
  const hooks = sessionHooks(policy, () => now)
  const ctx = {
    path: '/sign-in/email-otp',
    headers: headers({
      'expo-origin': 'atelier://',
      'user-agent': 'Atelier/42 CFNetwork/1568.200.51 Darwin/24.1.0',
    }),
  }
  const created = await hooks.create.before(
    { userId: 'u1', ipAddress: '203.0.113.7', userAgent: 'Atelier/42', expiresAt: now },
    ctx,
  )
  assert.deepEqual(created.data, {
    userId: 'u1',
    ipAddress: null,
    userAgent: 'Atelier/42',
    expiresAt: new Date(now.getTime() + 90 * day),
    client: 'app',
    device: 'iPhone · app Atelier',
  })
  // Sans politique (les options seules) : la session est laissée telle quelle, sans adresse.
  const bare = await sessionHooks(undefined, () => now).create.before(
    { userId: 'u1', ipAddress: '203.0.113.7', expiresAt: now },
    null,
  )
  assert.deepEqual(bare.data, { userId: 'u1', ipAddress: null, expiresAt: now })
})

void test('CPT-102 : la session glisse au plus une fois par jour, de la durée de son client ; expirée, elle ne revit pas', () => {
  const web = {
    client: 'web',
    updatedAt: new Date(now.getTime() - 2 * day),
    expiresAt: new Date(now.getTime() + day),
  }
  assert.deepEqual(slidSession(policy, web, now), new Date(now.getTime() + 30 * day))
  const app = { ...web, client: 'app' }
  assert.deepEqual(slidSession(policy, app, now), new Date(now.getTime() + 90 * day))
  // Servie il y a moins d’un jour : rien n’est écrit.
  assert.equal(
    slidSession(policy, { ...web, updatedAt: new Date(now.getTime() - 60_000) }, now),
    null,
  )
  // Expirée : elle reste expirée.
  assert.equal(slidSession(policy, { ...web, expiresAt: new Date(now.getTime() - 1) }, now), null)
  // Une session d’avant K3 (sans client) : la durée du site, la plus prudente.
  assert.deepEqual(
    slidSession(policy, { ...web, client: null }, now),
    new Date(now.getTime() + 30 * day),
  )
  // Sans politique : Better Auth seul (aucun glissement à nous).
  assert.equal(slidSession(undefined, web, now), null)
})

void test('les options de Better Auth : la plus longue durée, le renouvellement à nous, les deux champs de la session', () => {
  // The options build the module's pool, never connected here.
  process.env['DATABASE_URL'] ||= 'postgresql://unit:unit@127.0.0.1:1/unit_test'
  const options = getAuthOptions(placeholderSenders, 'https://example.test', {
    sessions: policy,
  })
  assert.equal(options.session.expiresIn, 90 * 24 * 60 * 60)
  assert.equal(options.session.updateAge, SESSION_UPDATE_AGE_SECONDS)
  assert.equal(options.session.disableSessionRefresh, true)
  // Pas de cache dans le cookie : une session fermée l’est tout de suite (CPT-104).
  assert.equal('cookieCache' in options.session, false)
  assert.deepEqual(options.session.additionalFields, SESSION_FIELDS)
  assert.deepEqual(Object.keys(SESSION_FIELDS).sort(), ['client', 'device'])
  for (const field of Object.values(SESSION_FIELDS)) assert.equal(field.input, false)
  assert.ok(options.plugins.some((plugin) => plugin.id === 'accounts-devices'))
  // Les options seules (scripts, différence des migrations) : la durée d’aujourd’hui.
  const bare = getAuthOptions(placeholderSenders, 'https://example.test')
  assert.equal(bare.session.expiresIn, 7 * 24 * 60 * 60)
})

void test('CPT-103 : Appareils lit les sessions vivantes du compte, la sienne d’abord, sans jeton ni adresse', async () => {
  const { adapter } = memoryAdapter({
    session: [
      session({ id: 's1', updatedAt: new Date(now.getTime() - 5 * day) }),
      session({
        id: 's2',
        client: 'app',
        device: 'iPhone · app Atelier',
        updatedAt: new Date(now.getTime() - day),
      }),
      session({ id: 's3', updatedAt: new Date(now.getTime() - 3 * day) }),
      session({ id: 'gone', expiresAt: new Date(now.getTime() - 1) }),
      session({ id: 'other', userId: 'u2' }),
    ],
  })
  const listed = await liveSessionRows(adapter, 'u1', 's3', now)
  assert.deepEqual(
    listed.map((row) => [row.id, row.current]),
    [
      ['s3', true],
      ['s2', false],
      ['s1', false],
    ],
  )
  for (const row of listed) {
    assert.equal('token' in row, false)
    assert.equal('ipAddress' in row, false)
    assert.equal('userAgent' in row, false)
  }
  assert.deepEqual(listed[1], {
    id: 's2',
    client: 'app',
    device: 'iPhone · app Atelier',
    createdAt: new Date(now.getTime() - 3 * day),
    lastUsedAt: new Date(now.getTime() - day),
    current: false,
  })
})

void test('CPT-104 : fermer une session n’efface que celle du compte qui demande, jamais celle d’un autre', async () => {
  const { adapter, rows } = memoryAdapter({
    session: [session({ id: 's1' }), session({ id: 's2' }), session({ id: 's9', userId: 'u2' })],
  })
  assert.equal(await closeSessionRow(adapter, 'u1', 's2'), true)
  assert.deepEqual(idsOf(rows, 'session'), ['s1', 's9'])
  // La session d’un autre compte : rien ne part, et la réponse ne dit pas qu’elle existe.
  assert.equal(await closeSessionRow(adapter, 'u1', 's9'), false)
  assert.deepEqual(idsOf(rows, 'session'), ['s1', 's9'])
})

void test('CPT-104 : « Se déconnecter de tous mes appareils » les ferme toutes, sauf celle-ci si la personne le choisit', async () => {
  const kept = memoryAdapter({
    session: [session({ id: 's1' }), session({ id: 's2' }), session({ id: 's9', userId: 'u2' })],
  })
  assert.equal(await closeAllSessionRows(kept.adapter, 'u1', 's1'), 1)
  assert.deepEqual(idsOf(kept.rows, 'session'), ['s1', 's9'])
  const all = memoryAdapter({
    session: [session({ id: 's1' }), session({ id: 's2' }), session({ id: 's9', userId: 'u2' })],
  })
  assert.equal(await closeAllSessionRows(all.adapter, 'u1'), 2)
  assert.deepEqual(idsOf(all.rows, 'session'), ['s9'])
})

void test('le journal : un événement par ligne, sans adresse ni contenu ; les avis pour une passkey et une identité liée', async () => {
  assert.deepEqual([...NOTICE_KINDS].sort(), ['identity.linked', 'passkey.added'])
  const { adapter, rows } = memoryAdapter()
  const told: unknown[] = []
  const event: SecurityEvent = {
    authUserId: 'u1',
    kind: 'identity.linked',
    method: 'google',
    client: 'web',
    device: 'Mac · Safari',
    at: now,
  }
  await recordSecurityEvent(adapter, event, {
    id: () => 'e1',
    told: (recorded) => told.push(recorded),
  })
  assert.deepEqual(rows['securityEvent'], [
    {
      id: 'e1',
      userId: 'u1',
      kind: 'identity.linked',
      method: 'google',
      client: 'web',
      device: 'Mac · Safari',
      createdAt: now,
    },
  ])
  assert.deepEqual(told, [{ ...event, notice: true }])
  await recordSecurityEvent(
    adapter,
    { authUserId: 'u1', kind: 'session.closed', at: now },
    {
      id: () => 'e2',
      // assert.deepEqual narrowed `told` above: it stays a list of anything.
      told: (recorded) => (told as unknown[]).push(recorded),
    },
  )
  assert.equal((told[1] as { notice: boolean }).notice, false)
  assert.deepEqual(
    (await securityEventRows(adapter, 'u1')).map((row) => row.kind),
    ['identity.linked', 'session.closed'],
  )
})

void test('le journal garde un an, puis le ménage horaire l’efface ; il part avec le compte (cascade)', async () => {
  assert.equal(SECURITY_EVENT_RETENTION_DAYS, 365)
  const { adapter, rows } = memoryAdapter({
    securityEvent: [
      { id: 'old', userId: 'u1', kind: 'sign_in', createdAt: new Date(now.getTime() - 366 * day) },
      { id: 'new', userId: 'u1', kind: 'sign_in', createdAt: new Date(now.getTime() - 364 * day) },
    ],
  })
  await purgeSecurityEvents(adapter, now)
  assert.deepEqual(idsOf(rows, 'securityEvent'), ['new'])
})

void test('les modules entendent chaque événement ; un module qui échoue est signalé et n’arrête rien', async () => {
  const heard: string[] = []
  const failures: unknown[] = []
  await tellSecurityEvent(
    [
      { securityEvent: () => Promise.reject(new Error('boom')) },
      {
        securityEvent: (event) => {
          heard.push(`${event.kind}:${String(event.notice)}`)
          return Promise.resolve()
        },
      },
    ],
    { authUserId: 'u1', kind: 'passkey.added', method: 'passkey', at: now, notice: true },
    (error) => failures.push(error),
  )
  assert.deepEqual(heard, ['passkey.added:true'])
  assert.equal(failures.length, 1)
  assert.equal(
    isAccountSecurityExtension({ security: { securityEvent: () => Promise.resolve() } }),
    true,
  )
  assert.equal(isAccountSecurityExtension({ security: {} }), false)
})

void test('le moyen d’une connexion se lit au chemin qui l’a ouverte', () => {
  assert.equal(signInMethodOf('/sign-in/email-otp', {}), 'email-code')
  assert.equal(signInMethodOf('/magic-link/verify', {}), 'email-link')
  assert.equal(signInMethodOf('/passkey/verify-authentication', {}), 'passkey')
  assert.equal(signInMethodOf('/callback/google', {}), 'google')
  assert.equal(signInMethodOf('/callback/apple', {}), 'apple')
  assert.equal(signInMethodOf('/sign-in/social', { provider: 'apple' }), 'apple')
  assert.equal(signInMethodOf('/apple-relay/link', {}), 'apple')
  assert.equal(signInMethodOf('/sign-in/email-otp/review', {}), 'email-code')
  assert.equal(signInMethodOf('/somewhere-else', {}), null)
})

void test('CPT-107 : une identité qui rejoint un compte déjà ouvert est une liaison ; celle qui l’ouvre ne l’est pas', () => {
  const opened = new Date(now.getTime() - 30 * day)
  assert.equal(identityLinked({ providerId: 'google' }, { createdAt: opened }, now), true)
  // La première connexion par Google : l’utilisateur et son identité naissent ensemble.
  assert.equal(
    identityLinked({ providerId: 'google' }, { createdAt: new Date(now.getTime() - 2000) }, now),
    false,
  )
  assert.equal(identityLinked({ providerId: 'credential' }, { createdAt: opened }, now), false)
  assert.equal(identityLinked({ providerId: 'google' }, null, now), false)
})

void test('sign_in.refused : un code refusé d’un compte qui existe, rangé par son identifiant ; sans compte, rien', () => {
  assert.deepEqual(refusedSignInOf('/sign-in/email-otp', { user: { id: 'u1' } }, now), {
    authUserId: 'u1',
    kind: 'sign_in.refused',
    method: 'email-code',
    at: now,
  })
  // Une adresse sans compte : aucune ligne, et jamais une ligne rangée par l’adresse (règle 8 ter).
  assert.equal(refusedSignInOf('/sign-in/email-otp', null, now), null)
})

void test('K4 (CPT-101) : une connexion de moins de dix minutes ajoute une passkey sans code ; son nom suit l’appareil', () => {
  const now = new Date('2027-01-04T10:00:00Z')
  assert.equal(
    recentSignIn(new Date(now.getTime() - (RECENT_SIGN_IN_SECONDS - 1) * 1000), now),
    true,
  )
  assert.equal(recentSignIn(new Date(now.getTime() - RECENT_SIGN_IN_SECONDS * 1000), now), false)
  assert.equal(recentSignIn('2027-01-04T09:55:00.000Z', now), true)
  assert.equal(passkeyName('iPhone · Safari'), 'iPhone')
  assert.equal(passkeyName('Mac · app'), 'Mac')
  assert.equal(passkeyName(null), 'Passkey')
  assert.equal(passkeyName('  '), 'Passkey')
})
