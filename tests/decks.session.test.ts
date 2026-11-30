import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Payload } from 'payload'
import { displayedCustomerFrom } from '../src/modules/decks/ui/displayed-customer'

/** A Payload whose auth records the headers it was given and answers `user`. */
function fakePayload(user: unknown) {
  const seen: Headers[] = []
  const payload = {
    config: { cookiePrefix: 'payload' },
    auth: async ({ headers }: { headers: Headers }) => {
      seen.push(headers)
      return { user }
    },
  } as unknown as Payload
  return { payload, seen }
}

const visitor = { collection: 'customers', id: 7 }

void test('displayedCustomerFrom reads the visitor session even on a cross-site navigation', async () => {
  const { payload, seen } = fakePayload(visitor)
  const request = new Headers({
    cookie: 'better-auth.session_token=abc; payload-token=admin',
    'sec-fetch-site': 'cross-site',
    authorization: 'users API-Key secret',
  })
  assert.equal(await displayedCustomerFrom(payload, request), 7)
  const sent = seen[0]
  assert.ok(sent)
  assert.equal(sent.get('sec-fetch-site'), 'same-origin')
  assert.equal(sent.get('cookie'), 'better-auth.session_token=abc')
  assert.equal(sent.get('authorization'), null)
})

void test('displayedCustomerFrom: no cookie, or only the administration’s, is nobody', async () => {
  const { payload, seen } = fakePayload(visitor)
  assert.equal(await displayedCustomerFrom(payload, new Headers()), null)
  assert.equal(
    await displayedCustomerFrom(payload, new Headers({ cookie: 'payload-token=admin' })),
    null,
  )
  assert.equal(seen.length, 0, 'no session read without a visitor cookie')
})

void test('displayedCustomerFrom: an administrator user is never a visitor', async () => {
  const { payload } = fakePayload({ collection: 'users', id: 1 })
  assert.equal(await displayedCustomerFrom(payload, new Headers({ cookie: 'x=1' })), null)
})

void test('displayedCustomerFrom: a failing session read shows the page signed out', async () => {
  const payload = {
    config: { cookiePrefix: 'payload' },
    auth: async () => {
      throw new Error('database unavailable')
    },
  } as unknown as Payload
  assert.equal(
    await displayedCustomerFrom(payload, new Headers({ cookie: 'better-auth.session_token=abc' })),
    null,
  )
})
