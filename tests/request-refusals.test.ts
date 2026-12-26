import assert from 'node:assert/strict'
import { test } from 'node:test'
import { refusalResponse } from '../src/core/http/refusals'
import { RequestError } from '../src/core/http/request-guards'

const refused = async (response: Response | null) =>
  response
    ? {
        status: response.status,
        body: (await response.json()) as unknown,
        retry: response.headers.get('Retry-After'),
        cache: response.headers.get('Cache-Control'),
      }
    : null

void test('every route refuses a guarded request and a body that is not JSON the same way', async () => {
  assert.deepEqual(await refused(refusalResponse(new RequestError('origin'))), {
    status: 403,
    body: { error: 'origin' },
    retry: null,
    cache: 'private, no-store',
  })
  assert.equal((await refused(refusalResponse(new RequestError('too_large'))))?.status, 413)
  assert.equal((await refused(refusalResponse(new RequestError('invalid_request'))))?.status, 400)
  assert.deepEqual((await refused(refusalResponse(new SyntaxError('Unexpected token'))))?.body, {
    error: 'invalid_request',
  })
  assert.equal(refusalResponse(new Error('boom')), null)
})

void test('a brick adds its own refusals, read after the core’s', async () => {
  class Limited extends Error {}
  const limit = (error: unknown) =>
    error instanceof Limited ? { status: 429, code: 'rate_limit', retryAfter: 60 } : null
  assert.deepEqual(await refused(refusalResponse(new Limited(), limit)), {
    status: 429,
    body: { error: 'rate_limit' },
    retry: '60',
    cache: 'private, no-store',
  })
  assert.equal(refusalResponse(new Limited()), null)
})
