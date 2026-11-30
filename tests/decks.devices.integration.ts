import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { devices } from '../src/modules/decks/composition'
import { closeAuth } from '../src/modules/accounts/server'

if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const payload = await getPayload({ config })
try {
  const customer = await payload.create({
    collection: 'customers',
    data: { authUserId: randomUUID(), email: 'device@example.test' },
  })
  const api = devices(payload)
  const start = await api.startDeviceAuthorization({ deviceName: 'a'.repeat(79) + '🐙' })
  assert.equal(
    await api.approveDevice({ userCode: start.userCode, customerId: customer.id }),
    'approved',
  )
  const results = await Promise.all([
    api.pollDeviceToken({ deviceCode: start.deviceCode }),
    api.pollDeviceToken({ deviceCode: start.deviceCode }),
  ])
  assert.equal(
    results.filter((r) => r.status === 'token').length,
    1,
    'one concurrent exchange wins',
  )
  const result = results.find((r) => r.status === 'token')
  assert.ok(result)
  assert.equal((await api.deviceIdentity(result.token))?.name, customer.email)
  assert.equal((await api.listDevices(customer.id))[0]?.name, 'a'.repeat(79) + '🐙')
  assert.equal(await api.revokeDeviceToken(result.token), true)
  assert.equal(await api.deviceIdentity(result.token), null)
  const next = await api.startDeviceAuthorization({ deviceName: 'Anki deletion' })
  await api.approveDevice({ userCode: next.userCode, customerId: customer.id })
  const issued = await api.pollDeviceToken({ deviceCode: next.deviceCode })
  assert.ok(issued.status === 'token')
  for (const collection of ['device-tokens', 'device-authorizations'] as const) {
    await assert.rejects(payload.find({ collection, overrideAccess: false }), { status: 403 })
  }
  await payload.delete({ collection: 'customers', id: customer.id })
  assert.equal(await api.deviceIdentity(issued.token), null)
  assert.deepEqual(await api.listDevices(customer.id), [])
  console.log(
    'Devices: real store, concurrent exchange, revocation, deletion and permissions passed.',
  )
} finally {
  await closeAuth()
  await payload.destroy()
}
