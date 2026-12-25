// A site's own request body limits (site.config.json `requests.bodyLimits`): the proxy refuses a
// body over 1 MB, except on the paths a site names, each within its own limit; next.config.mjs
// lets Next.js buffer up to the largest of them.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  DEFAULT_BODY_BYTES,
  bodyLimitFor,
  checkedBodyLimits,
  largestBodyLimit,
} from '../src/core/http/body-limits.mjs'
import { parseSite } from '../src/core/site'

const limits = [{ path: '/api/publish', maxBytes: 20 * 1024 * 1024 }]

void test('1 MB everywhere, a named path and what is under it its own limit', () => {
  assert.equal(DEFAULT_BODY_BYTES, 1024 * 1024)
  assert.equal(bodyLimitFor('/api/publish', limits), 20 * 1024 * 1024)
  assert.equal(bodyLimitFor('/api/publish/deck', limits), 20 * 1024 * 1024)
  assert.equal(bodyLimitFor('/api/publisher', limits), DEFAULT_BODY_BYTES)
  assert.equal(bodyLimitFor('/api/publish'), DEFAULT_BODY_BYTES)
})

void test('Next.js buffers up to the largest limit, never below 1 MB', () => {
  assert.equal(largestBodyLimit(limits), 20 * 1024 * 1024)
  assert.equal(largestBodyLimit([]), DEFAULT_BODY_BYTES)
  assert.equal(largestBodyLimit([{ path: '/api/x', maxBytes: 1000 }]), DEFAULT_BODY_BYTES)
})

void test('a limit is a path and a size up to 50 MB, nothing else', () => {
  assert.deepEqual(checkedBodyLimits(limits), limits)
  for (const bad of [
    [{ path: 'api/publish', maxBytes: 1 }],
    [{ path: '/api/publish', maxBytes: 60 * 1024 * 1024 }],
    [{ path: '/api/publish', maxBytes: 0 }],
    {},
  ])
    assert.throws(() => checkedBodyLimits(bad), JSON.stringify(bad))
  const raw = JSON.parse(readFileSync('site.config.json', 'utf8')) as Record<string, unknown>
  assert.deepEqual(parseSite({ ...raw, requests: { bodyLimits: limits } }).requests, {
    bodyLimits: limits,
  })
  assert.throws(() =>
    parseSite({ ...raw, requests: { bodyLimits: [{ path: '/x', maxBytes: -1 }] } }),
  )
})
