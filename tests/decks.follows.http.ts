import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { closeAuth } from '../src/modules/accounts/server'
import { devices } from '../src/modules/decks/composition'
import {
  approveDeck,
  chooseHandle,
  createDeck,
  regenerateToken,
  editionAddress,
  followEdition,
  hideDeck,
} from '../src/modules/decks/server'
import { catalogueArchive, catalogueDeck } from './support/catalogue-seed'
import { present } from './support/present'
import { TEST_TAGS } from './support/in-memory-tags'

// GET and DELETE /api/anki/follows on the production build of the decks stage (tests/run.mjs):
// the add-on reads the account's follows (made on the site) and unfollows; there is no PUT.
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const origin = present(process.env['TEST_ORIGIN'])
const payload = await getPayload({ config })
const field = (value: unknown, key: string): unknown => Reflect.get(Object(value), key)

async function call(
  method: 'GET' | 'DELETE' | 'PUT',
  headers: Record<string, string>,
  body?: string,
) {
  const response = await fetch(`${origin}/api/anki/follows`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body }),
    redirect: 'manual',
  })
  assert.equal(response.headers.get('set-cookie'), null)
  const text = await response.text()
  return {
    status: response.status,
    headers: response.headers,
    json: text ? (JSON.parse(text) as unknown) : null,
  }
}

async function deviceToken(customerId: number): Promise<string> {
  const api = devices(payload)
  const start = await api.startDeviceAuthorization({ deviceName: 'Anki follows' })
  assert.equal(await api.approveDevice({ userCode: start.userCode, customerId }), 'approved')
  const issued = await api.pollDeviceToken({ deviceCode: start.deviceCode })
  assert.ok(issued.status === 'token')
  return issued.token
}

try {
  const customer = async (name: string) =>
    payload.create({
      collection: 'customers',
      data: {
        authUserId: randomUUID(),
        email: `${name}-${randomBytes(3).toString('hex')}@example.test`,
      },
      overrideAccess: true,
    })
  const author = await customer('follow-author')
  const handle = `suivi-${randomBytes(3).toString('hex')}`
  await chooseHandle(payload, author.id, handle)
  const { deck } = await createDeck(payload, author.id, 'verbes', TEST_TAGS)
  const publishToken = await regenerateToken(payload, author.id, 'verbes')
  for (const edition of ['fr', 'en'] as const) {
    const response = await fetch(`${origin}/api/envois/publish/${edition}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/gzip', Authorization: `Bearer ${publishToken}` },
      body: new Uint8Array(
        await catalogueArchive(catalogueDeck({ id: 'verbes', edition, version: 'v1' })),
      ),
    })
    assert.equal(response.status, 200, await response.text())
  }
  await approveDeck(payload, deck.id)
  const fr = editionAddress(payload.config.serverURL, handle, 'verbes', 'fr')
  const en = editionAddress(payload.config.serverURL, handle, 'verbes', 'en')
  assert.ok(fr.startsWith(origin), `${fr} is on ${origin}`)

  const learner = await customer('follow-learner')
  const token = await deviceToken(learner.id)
  const auth = { Authorization: `Bearer ${token}` }

  // 401: no token, a publish token, a cookie only.
  for (const headers of [
    {},
    { Authorization: `Bearer ${publishToken}` },
    { Authorization: 'Bearer ena_x' },
  ]) {
    const refused = await call('GET', headers)
    assert.equal(refused.status, 401)
    assert.deepEqual(refused.json, { error: 'invalid_token' })
    assert.equal(refused.headers.get('cache-control'), 'no-store')
    assert.equal((await call('DELETE', headers, JSON.stringify({ address: fr }))).status, 401)
  }
  // The add-on never adds a follow.
  assert.equal((await call('PUT', auth, JSON.stringify({ address: fr }))).status, 405)

  // Empty at first, then what the site followed.
  const empty = await call('GET', auth)
  assert.equal(empty.status, 200)
  assert.equal(empty.headers.get('cache-control'), 'no-store')
  assert.deepEqual(field(empty.json, 'follows'), [])
  const emptyRevision = String(field(empty.json, 'revision'))
  assert.match(emptyRevision, /^[0-9a-f]{32}$/)
  assert.notEqual(await followEdition(payload, learner.id, fr), 'not_found')
  const listed = await call('GET', { ...auth, 'If-None-Match': `"${emptyRevision}"` })
  assert.equal(listed.status, 200)
  const follows = field(listed.json, 'follows') as unknown[]
  assert.equal(follows.length, 1)
  assert.deepEqual(Object.keys(follows[0] as object).sort(), [
    'address',
    'deck_id',
    'edition',
    'followed_at',
    'handle',
    'icon',
    'name',
    'state',
  ])
  assert.equal(field(follows[0], 'address'), fr)
  assert.equal(field(follows[0], 'state'), 'available')
  assert.equal(field(follows[0], 'name'), 'Verbes irréguliers')
  assert.match(String(field(follows[0], 'followed_at')), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
  const revision = String(field(listed.json, 'revision'))
  assert.equal(listed.headers.get('etag'), `"${revision}"`)

  // 304 while nothing changes, 200 after a change.
  const cached = await call('GET', { ...auth, 'If-None-Match': `"${revision}"` })
  assert.equal(cached.status, 304)
  assert.equal(cached.headers.get('etag'), `"${revision}"`)
  assert.equal(cached.headers.get('cache-control'), 'no-store')
  assert.notEqual(await followEdition(payload, learner.id, en), 'not_found')
  const two = await call('GET', { ...auth, 'If-None-Match': `"${revision}"` })
  assert.equal(two.status, 200)
  assert.deepEqual(
    (field(two.json, 'follows') as unknown[]).map((f) => field(f, 'address')),
    [en, fr],
  )

  // Hidden: still listed, withdrawn.
  await hideDeck(payload, deck.id, 'test')
  const hidden = await call('GET', auth)
  assert.deepEqual(
    (field(hidden.json, 'follows') as unknown[]).map((f) => field(f, 'state')),
    ['withdrawn', 'withdrawn'],
  )

  // DELETE: idempotent, another host changes nothing, bodies checked.
  for (let i = 0; i < 2; i++) {
    const removed = await call('DELETE', auth, JSON.stringify({ address: en }))
    assert.equal(removed.status, 204)
    assert.equal(removed.headers.get('cache-control'), 'no-store')
  }
  const elsewhere = fr.replace(new URL(fr).host, 'other.example')
  assert.equal((await call('DELETE', auth, JSON.stringify({ address: elsewhere }))).status, 204)
  const after = await call('GET', auth)
  assert.deepEqual(
    (field(after.json, 'follows') as unknown[]).map((f) => field(f, 'address')),
    [fr],
  )
  const large = await call('DELETE', auth, JSON.stringify({ address: fr, pad: 'x'.repeat(5000) }))
  assert.equal(large.status, 400)
  assert.deepEqual(large.json, { error: 'invalid_request' })
  assert.equal((await call('DELETE', auth, '{}')).status, 400)
  assert.equal((await call('DELETE', auth, 'nope')).status, 400)

  // Another account's token sees its own list only.
  const other = await customer('follow-other')
  const otherToken = await deviceToken(other.id)
  assert.deepEqual(
    field((await call('GET', { Authorization: `Bearer ${otherToken}` })).json, 'follows'),
    [],
  )

  // Revoked: 401.
  assert.equal(await devices(payload).revokeDeviceToken(token), true)
  assert.equal((await call('GET', auth)).status, 401)
  assert.equal((await call('DELETE', auth, JSON.stringify({ address: fr }))).status, 401)
  console.log(
    'Follows HTTP: token checks, list, ETag/304, withdrawn, idempotent DELETE and limits passed.',
  )
} finally {
  await closeAuth()
  await payload.destroy()
}
