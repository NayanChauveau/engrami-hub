import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PayloadRequest } from 'payload'
import { cardSuggestionsEndpoints } from '../src/modules/decks/adapters/payload/card-suggestions-endpoints'

// POST /api/card-suggestions/:id/block and /dismiss: the administrator's gate, the id check and
// the rollback of a failed action. The moderation itself runs against the database (see
// tests/decks.card-suggestions.integration.ts).

const endpoint = (path: string) => {
  const found = cardSuggestionsEndpoints.find((candidate) => candidate.path === path)
  assert.ok(found)
  return found.handler
}

/** A request of a verified administrator (the second factor off, as in the test suite). */
function request(options: { admin: boolean; id: string; body?: string }) {
  const log: string[] = []
  const payload = {
    config: { custom: { totp: { pluginOptions: { disabled: true } } } },
    db: {
      beginTransaction: () => {
        log.push('begin')
        return Promise.resolve('tx')
      },
      commitTransaction: () => {
        log.push('commit')
        return Promise.resolve()
      },
      rollbackTransaction: () => {
        log.push('rollback')
        return Promise.resolve()
      },
    },
  }
  const user = options.admin
    ? { collection: 'users', role: 'admin', _strategy: 'totp', hasTotp: true }
    : { collection: 'customers', id: 3 }
  const req = {
    user,
    payload,
    routeParams: { id: options.id },
    headers: new Headers(),
    json: () => Promise.resolve(JSON.parse(options.body ?? '{}')),
  } as unknown as PayloadRequest
  return { req, log }
}

for (const path of ['/:id/block', '/:id/dismiss']) {
  void test(`${path}: a visitor is refused before anything is read or opened`, async () => {
    const { req, log } = request({ admin: false, id: '5' })
    const response = await endpoint(path)(req)
    assert.equal(response.status, 403)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.deepEqual(log, [])
  })

  void test(`${path}: an id that is not a serial number is a 404, no transaction`, async () => {
    for (const id of ['abc', '0', '007', '99999999999', '']) {
      const { req, log } = request({ admin: true, id })
      const response = await endpoint(path)(req)
      assert.equal(response.status, 404, id)
      assert.deepEqual(await response.json(), {
        code: 'not_found',
        message: 'Signalement introuvable ou déjà traité.',
      })
      assert.deepEqual(log, [])
    }
  })

  void test(`${path}: a failure inside the action rolls the transaction back and is rethrown`, async () => {
    // The payload has no collections: the moderation fails on its first read.
    const { req, log } = request({ admin: true, id: '5', body: '{"reason":"abus"}' })
    await assert.rejects(async () => endpoint(path)(req))
    assert.deepEqual(log, ['begin', 'rollback'])
  })
}
