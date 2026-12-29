// The quality jobs take only the commit tested (actions/checkout, depth 1): no origin/main. A
// site's check that compares with what production runs (its migrations against production's, for
// instance) skipped there (28 December 2026), and a cited test skipped makes its rule red. Each
// quality job fetches origin/main, one commit deep, right after its checkout.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

void test('every quality job fetches origin/main after its checkout', () => {
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8')
  const start = ci.indexOf('\n  quality:')
  const end = ci.indexOf('\n  modules:', start)
  const quality = ci.slice(start, end)
  const checkout = quality.indexOf('actions/checkout@')
  const fetch = quality.indexOf(
    'git fetch --no-tags --depth=1 origin +refs/heads/main:refs/remotes/origin/main',
  )
  assert.ok(checkout > 0, 'the quality job checks out')
  assert.ok(fetch > checkout, 'then fetches origin/main')
})
