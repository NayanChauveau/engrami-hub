import { createDeviceRoutes } from '../src/modules/decks/adapters/http/device-routes'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { test } from 'node:test'
import {
  cleanDeviceName,
  formatUserCode,
  isDeviceToken,
  newDeviceToken,
  newUserCode,
  parseUserCode,
  USER_CODE_ALPHABET,
} from '../src/modules/decks/domain/device'
import {
  deviceUseCases,
  type DeviceAuthorizationRecord,
  type DevicePollResult,
  type DeviceTokenRecord,
  type DevicesStore,
} from '../src/modules/decks/application/devices'

function fixture() {
  let time = new Date('2026-11-27T12:00:00Z')
  const authorizations: DeviceAuthorizationRecord[] = []
  const tokens: DeviceTokenRecord[] = []
  const store: DevicesStore = {
    async createAuthorization(value) {
      const row = { ...value, id: authorizations.length + 1 }
      authorizations.push(row)
      return row
    },
    async findAuthorizationByDeviceCodeHash(hash) {
      const record = authorizations.find((a) => a.deviceCodeHash === hash)
      return record ? { ...record } : null
    },
    async findAuthorizationByUserCode(code) {
      return authorizations.find((a) => a.userCode === code) ?? null
    },
    async updateAuthorization(id, status, patch) {
      const a = authorizations.find((a) => a.id === id && a.status === status)
      if (!a) return false
      Object.assign(a, patch)
      return true
    },
    async createToken(value) {
      const row = { ...value, id: tokens.length + 1 }
      tokens.push(row)
      return row
    },
    async findTokenByHash(hash) {
      return tokens.find((t) => t.tokenHash === hash) ?? null
    },
    async touchToken(id, at) {
      const row = tokens.find((t) => t.id === id)
      if (row) row.lastUsedAt = at
    },
    async revokeToken(id, at) {
      const row = tokens.find((t) => t.id === id)
      if (row) row.revokedAt = at
    },
    async listTokens(customerId) {
      return tokens
        .filter((t) => t.customerId === customerId && !t.revokedAt)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    },
    async revokeAllTokens(customerId, at) {
      tokens
        .filter((t) => t.customerId === customerId)
        .forEach((t) => {
          t.revokedAt = at
        })
    },
  }
  const api = deviceUseCases({
    store,
    now: () => time,
    random: randomBytes,
    hash: (s) => createHash('sha256').update(s).digest('hex'),
    displayName: async () => 'demo',
  })
  return {
    api,
    authorizations,
    tokens,
    now: () => time.getTime(),
    advance: (s: number) => {
      time = new Date(time.getTime() + s * 1000)
    },
  }
}

void test('device codes, names and tokens have the prescribed formats', () => {
  assert.equal(parseUserCode('kqrd t422'), parseUserCode('KQRD-T422'))
  assert.equal(parseUserCode('KQRD-T42'), null)
  assert.equal(parseUserCode('0OIL-T422'), null)
  assert.equal(formatUserCode('KQRDT422'), 'KQRD-T422')
  for (let i = 0; i < 1000; i++) {
    const code = newUserCode(randomBytes)
    assert.equal(code.length, 8)
    assert.match(code, new RegExp(`^[${USER_CODE_ALPHABET}]{8}$`))
  }
  const result = newDeviceToken(randomBytes, () => 'hash')
  assert.ok(isDeviceToken(result.token))
  assert.equal(result.hash, 'hash')
  assert.equal(cleanDeviceName('  Anki\n  Mac\u0000 '), 'Anki Mac')
  for (const value of [null, '', ' '.repeat(3), 'a'.repeat(81)])
    assert.equal(cleanDeviceName(value), null)
})

void test('start, pending, approve, exchange once; only hashes are stored', async () => {
  const { api, advance, authorizations, tokens } = fixture()
  const start = await api.startDeviceAuthorization({ deviceName: 'Anki' })
  assert.equal(start.expiresIn, 600)
  assert.equal(start.interval, 5)
  assert.equal((await api.pollDeviceToken({ deviceCode: start.deviceCode })).status, 'pending')
  assert.equal(await api.approveDevice({ userCode: start.userCode, customerId: 1 }), 'approved')
  assert.equal(await api.approveDevice({ userCode: start.userCode, customerId: 1 }), 'used')
  advance(5)
  const result = await api.pollDeviceToken({ deviceCode: start.deviceCode })
  assert.ok(result.status === 'token')
  assert.equal(result.name, 'demo')
  assert.ok(!JSON.stringify([...authorizations, ...tokens]).includes(result.token))
  assert.ok(!JSON.stringify(authorizations).includes(start.deviceCode))
  assert.equal((await api.pollDeviceToken({ deviceCode: start.deviceCode })).status, 'expired')
  const identity = await api.deviceIdentity(result.token)
  assert.equal(identity?.customerId, 1)
  assert.ok(identity)
  assert.equal(await api.revokeDevice(2, identity.deviceId), false)
  assert.equal(await api.revokeDeviceToken(result.token), true)
  assert.equal(await api.deviceIdentity(result.token), null)
  assert.equal(await api.deviceIdentity('ddk_' + 'a'.repeat(43)), null)
})

void test('poll interval, expiry, denial and account-wide revocation', async () => {
  const { api, advance } = fixture()
  const a = await api.startDeviceAuthorization({ deviceName: 'Anki' })
  await api.pollDeviceToken({ deviceCode: a.deviceCode })
  advance(2)
  assert.equal((await api.pollDeviceToken({ deviceCode: a.deviceCode })).status, 'slow_down')
  advance(601)
  assert.equal((await api.pollDeviceToken({ deviceCode: a.deviceCode })).status, 'expired')
  assert.equal(await api.approveDevice({ userCode: a.userCode, customerId: 1 }), 'expired')
  const b = await api.startDeviceAuthorization({ deviceName: 'Anki B' })
  assert.equal(await api.denyDevice({ userCode: b.userCode, customerId: 1 }), 'denied')
  assert.equal((await api.pollDeviceToken({ deviceCode: b.deviceCode })).status, 'denied')
  const c = await api.startDeviceAuthorization({ deviceName: 'Anki C' })
  await api.approveDevice({ userCode: c.userCode, customerId: 1 })
  const results = await Promise.all([
    api.pollDeviceToken({ deviceCode: c.deviceCode }),
    api.pollDeviceToken({ deviceCode: c.deviceCode }),
  ])
  assert.equal(results.filter((r) => r.status === 'token').length, 1)
  assert.equal((await api.listDevices(1)).length, 1)
  await api.revokeAllDevices(1)
  assert.deepEqual(await api.listDevices(1), [])
})

void test('120 pending polls at five-second intervals can still exchange without a 429', async () => {
  const { api } = fixture()
  let clock = 0
  let approved = false
  // Only the route budget uses this clock; grant timing is exercised by the domain tests.
  const service = {
    ...api,
    async pollDeviceToken(): Promise<DevicePollResult> {
      return approved
        ? { status: 'token', token: newDeviceToken(randomBytes, () => '').token, name: 'demo' }
        : { status: 'pending' }
    },
  }
  const routes = createDeviceRoutes({
    clock: () => clock,
    hash: (value) => value,
    service: async () => ({ api: service, origin: 'https://hub.test' }),
  })
  const grant = await api.startDeviceAuthorization({ deviceName: 'Anki' })
  const request = () =>
    new Request('https://hub.test/api/anki/token', {
      method: 'POST',
      body: JSON.stringify({ device_code: grant.deviceCode }),
    })
  for (let count = 0; count < 120; count++) {
    const response = await routes.pollToken(request())
    assert.equal(response.status, 400, `poll ${count + 1} must remain pending`)
    const data: unknown = await response.json()
    assert.equal(Reflect.get(Object(data), 'error'), 'authorization_pending')
    clock += 5000
  }
  assert.equal(await api.approveDevice({ userCode: grant.userCode, customerId: 1 }), 'approved')
  approved = true
  const exchanged = await routes.pollToken(request())
  assert.equal(exchanged.status, 200)
  const data: unknown = await exchanged.json()
  assert.ok(isDeviceToken(String(Reflect.get(Object(data), 'access_token'))))
})

void test('polling tolerates 4.5 seconds but slows down at 3 seconds', async () => {
  const { api, advance } = fixture()
  const grant = await api.startDeviceAuthorization({ deviceName: 'Anki' })
  assert.equal((await api.pollDeviceToken({ deviceCode: grant.deviceCode })).status, 'pending')
  advance(4.5)
  assert.equal((await api.pollDeviceToken({ deviceCode: grant.deviceCode })).status, 'pending')
  advance(3)
  assert.equal((await api.pollDeviceToken({ deviceCode: grant.deviceCode })).status, 'slow_down')
})

void test('120 real pending polls and approval exchange fit within the grant lifetime', async () => {
  const { api, advance, now } = fixture()
  const routes = createDeviceRoutes({
    clock: now,
    hash: (value) => value,
    service: async () => ({ api, origin: 'https://hub.test' }),
  })
  const grant = await api.startDeviceAuthorization({ deviceName: 'Anki' })
  const request = () =>
    new Request('https://hub.test/api/anki/token', {
      method: 'POST',
      body: JSON.stringify({ device_code: grant.deviceCode }),
    })
  for (let count = 0; count < 120; count++) {
    if (count > 0) advance(5)
    const response = await routes.pollToken(request())
    assert.equal(response.status, 400)
    const data: unknown = await response.json()
    assert.equal(Reflect.get(Object(data), 'error'), 'authorization_pending')
  }
  assert.equal(await api.approveDevice({ userCode: grant.userCode, customerId: 1 }), 'approved')
  advance(4.5) // t = 599.5 s: still inside the 600-second authorization.
  assert.equal((await routes.pollToken(request())).status, 200)
})

void test('device names strip Unicode format and bidirectional controls', () => {
  for (const control of [
    '\u200b',
    '\u200c',
    '\u200d',
    '\u202a',
    '\u202b',
    '\u202c',
    '\u202d',
    '\u202e',
    '\u2066',
    '\u2067',
    '\u2068',
    '\u2069',
    '\ufeff',
  ]) {
    assert.equal(cleanDeviceName(`Anki ${control} Mac`), 'Anki Mac')
    assert.equal(cleanDeviceName(control), null)
  }
})

void test('device name length counts Unicode code points rather than UTF-16 units', () => {
  const atLimit = 'a'.repeat(79) + '🐙'
  assert.equal(cleanDeviceName(atLimit), atLimit)
  assert.equal(cleanDeviceName(atLimit + 'b'), null)
})

void test('1000 malformed device codes allocate no limiter entries or service calls', async () => {
  const { api } = fixture()
  let calls = 0
  const routes = createDeviceRoutes({
    clock: () => 0,
    hash: (value) => value,
    service: async () => {
      calls++
      return { api, origin: 'https://hub.test' }
    },
  })
  for (let i = 0; i < 1000; i++) {
    const response = await routes.pollToken(
      new Request('https://hub.test/api/anki/token', {
        method: 'POST',
        body: JSON.stringify({ device_code: `bad-${i}` }),
      }),
    )
    assert.equal(response.status, 400)
  }
  assert.equal(routes.limits.poll.size(), 0)
  assert.equal(calls, 0)
})

void test('1000 malformed bearer tokens allocate no limiter entries or service calls', async () => {
  const { api } = fixture()
  let calls = 0
  const routes = createDeviceRoutes({
    clock: () => 0,
    hash: (value) => value,
    service: async () => {
      calls++
      return { api, origin: 'https://hub.test' }
    },
  })
  for (let i = 0; i < 1000; i++) {
    const headers = { Authorization: `Bearer bad-${i}` }
    assert.equal(
      (await routes.deviceMe(new Request('https://hub.test/api/anki/me', { headers }))).status,
      401,
    )
    assert.equal(
      (
        await routes.revokeDevice(
          new Request('https://hub.test/api/anki/revoke', { method: 'POST', headers }),
        )
      ).status,
      401,
    )
  }
  assert.equal(routes.limits.token.size(), 0)
  assert.equal(calls, 0)
})
