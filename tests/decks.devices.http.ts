import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { makeSignature } from 'better-auth/crypto'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { closeAuth, getAuth } from '../src/modules/accounts/server'
import { approveDevice, chooseHandle } from '../src/modules/decks/server'
import { present } from './support/present'

if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const origin = present(process.env['TEST_ORIGIN'])
const payload = await getPayload({ config })
const field = (value: unknown, key: string): unknown => Reflect.get(Object(value), key)
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
async function call(
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
  method = 'POST',
) {
  const response = await fetch(`${origin}/api/anki/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    redirect: 'manual',
  })
  assert.equal(response.headers.get('set-cookie'), null)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const json: unknown = response.status === 204 ? null : await response.json()
  return { response, json }
}
try {
  const first = await call('device', { device_name: '  Anki test  ' })
  assert.equal(first.response.status, 200)
  assert.deepEqual(Object.keys(first.json as Record<string, unknown>).sort(), [
    'device_code',
    'expires_in',
    'interval',
    'user_code',
    'verification_uri',
    'verification_uri_complete',
  ])
  const deviceCode = text(field(first.json, 'device_code'))
  const userCode = text(field(first.json, 'user_code'))
  assert.ok(/^[A-Za-z0-9_-]{43}$/.test(deviceCode))
  assert.ok(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/.test(userCode))
  assert.equal(field(first.json, 'expires_in'), 600)
  assert.equal(field(first.json, 'interval'), 5)
  assert.ok(text(field(first.json, 'verification_uri')).endsWith('/fr/anki/autoriser'))
  assert.ok(text(field(first.json, 'verification_uri_complete')).endsWith(`?code=${userCode}`))
  const en = await call('device', { device_name: 'English' }, { 'Accept-Language': 'en-GB' })
  assert.ok(text(field(en.json, 'verification_uri_complete')).includes('/en/anki/autoriser?code='))
  for (const body of [
    {},
    { device_name: '' },
    { device_name: 'a'.repeat(81) },
    { device_name: 'a'.repeat(5000) },
  ])
    assert.equal((await call('device', body)).response.status, 400)
  for (let i = 2; i < 10; i++)
    assert.equal((await call('device', { device_name: 'limit' })).response.status, 200)
  const pendingCode = text(field(en.json, 'device_code'))
  const limited = await call('device', { device_name: 'limit' })
  assert.equal(limited.response.status, 429)
  assert.ok(limited.response.headers.has('retry-after'))
  assert.equal(
    field((await call('token', { device_code: pendingCode })).json, 'error'),
    'authorization_pending',
  )
  assert.equal(
    field((await call('token', { device_code: pendingCode })).json, 'error'),
    'slow_down',
  )
  const context = await getAuth().$context
  const user = await context.internalAdapter.createUser(
    { email: `anki-${randomBytes(4).toString('hex')}@example.test`, name: '', emailVerified: true },
    { method: 'magic-link' },
  )
  const session = await context.internalAdapter.createSession(user.id)
  const cookie = `${context.authCookies.sessionToken.name}=${session.token}.${await makeSignature(session.token, context.secret)}`
  const me = await fetch(`${origin}/api/customers/me`, {
    headers: { cookie, 'Sec-Fetch-Site': 'same-origin' },
  })
  const customerId = Number(field(field(await me.json(), 'user'), 'id'))
  assert.ok(customerId > 0)
  await chooseHandle(payload, customerId, `anki-${randomUUID().slice(0, 8)}`)
  assert.equal(await approveDevice(payload, { userCode, customerId }), 'approved')
  const issued = await call('token', { device_code: deviceCode })
  assert.equal(issued.response.status, 200)
  const token = text(field(issued.json, 'access_token'))
  assert.ok(/^ena_[A-Za-z0-9_-]{43}$/.test(token))
  assert.equal(field(issued.json, 'token_type'), 'Bearer')
  assert.equal(
    field((await call('token', { device_code: deviceCode })).json, 'error'),
    'expired_token',
  )
  assert.equal(
    field((await call('token', { device_code: 'x'.repeat(43) })).json, 'error'),
    'expired_token',
  )
  const auth = { Authorization: `Bearer ${token}` }
  const publishWithDevice = await fetch(`${origin}/api/envois/publish/fr`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/gzip' },
    body: new Uint8Array(),
  })
  assert.equal(publishWithDevice.status, 401, 'a live device token cannot publish')

  const identity = await call('me', undefined, auth, 'GET')
  assert.equal(identity.response.status, 200)
  assert.deepEqual(Object.keys(identity.json as Record<string, unknown>), ['name'])
  for (const headers of [
    {},
    { Authorization: `Bearer enk_${'a'.repeat(43)}` },
    { cookie, 'Sec-Fetch-Site': 'same-origin' },
  ])
    assert.equal((await call('me', undefined, headers, 'GET')).response.status, 401)
  assert.equal((await call('revoke', undefined, auth)).response.status, 204)
  assert.equal((await call('me', undefined, auth, 'GET')).response.status, 401)
  assert.equal((await call('revoke', undefined, auth)).response.status, 401)
  // The two authenticated paths share the per-token budget; revoked tokens stay bounded too.
  for (let count = 4; count < 60; count++)
    assert.equal((await call('me', undefined, auth, 'GET')).response.status, 401)
  const tokenLimited = await call('me', undefined, auth, 'GET')
  assert.equal(tokenLimited.response.status, 429)
  assert.ok(tokenLimited.response.headers.has('retry-after'))
  // One unknown-code poll above has already used the first slot in this device-code bucket.
  for (let count = 1; count < 240; count++)
    assert.equal((await call('token', { device_code: 'x'.repeat(43) })).response.status, 400)
  const pollLimited = await call('token', { device_code: 'x'.repeat(43) })
  assert.equal(pollLimited.response.status, 429)
  assert.ok(pollLimited.response.headers.has('retry-after'))
  console.log(
    'Anki HTTP: shapes, locale, validation, limits, exchange, cookie isolation and revocation passed.',
  )
} finally {
  await closeAuth()
  await payload.destroy()
}
