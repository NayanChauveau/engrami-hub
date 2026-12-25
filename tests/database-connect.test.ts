// How long a new database connection may take (src/core/payload/config.ts): 5 s for a site, more
// for `pnpm test`, whose stages share one PostgreSQL side by side (tests/run.mjs).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { connectTimeout } from '../src/core/payload/config'

void test('5 s by default; DATABASE_CONNECT_TIMEOUT_MS when it is a whole number of milliseconds', () => {
  assert.equal(connectTimeout({}), 5000)
  for (const wrong of ['', '0', '-1', '2.5', 'abc'])
    assert.equal(connectTimeout({ DATABASE_CONNECT_TIMEOUT_MS: wrong }), 5000, wrong)
  assert.equal(connectTimeout({ DATABASE_CONNECT_TIMEOUT_MS: '30000' }), 30000)
})

void test('the suite gives its stages 30 s', () => {
  assert.match(readFileSync('tests/run.mjs', 'utf8'), /DATABASE_CONNECT_TIMEOUT_MS: '30000'/)
})
