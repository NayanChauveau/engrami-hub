// tests/run.mjs stops a stage that runs too long. The unit tests with their coverage took more than
// the default 3 minutes on GitHub's 4-core runner (run 47308235501, 4 December 2026) while they
// took 39 s on a 14-core Mac: their limit is their own, and it fits inside the CI job.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { STAGE_TIMEOUT_MS, UNIT_STAGE_TIMEOUT_MS, stagePatience } from './support/stage-limits.mjs'

const minutes = (ms: number) => ms / 60_000

void test('the unit tests with coverage get far more than a default stage, within the CI job', () => {
  assert.ok(minutes(UNIT_STAGE_TIMEOUT_MS) >= 3 * minutes(STAGE_TIMEOUT_MS))
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8')
  const quality = ci.slice(ci.indexOf('\n  quality:'))
  const job = Number(/timeout-minutes: (\d+)/.exec(quality)?.[1])
  // Room left in the static job for install, types, lint and the other stages.
  assert.ok(minutes(UNIT_STAGE_TIMEOUT_MS) <= job - 5, `${job} min`)
})

void test('tests/run.mjs gives the unit stage its own limit', () => {
  const runner = readFileSync('tests/run.mjs', 'utf8')
  assert.match(runner, /coverage-floor\.mjs[^\n]*\]\s*,\s*base\s*,\s*UNIT_STAGE_TIMEOUT_MS/)
  assert.match(runner, /'tests\/\*\.test\.tsx'\]\s*,\s*base\s*,\s*UNIT_STAGE_TIMEOUT_MS/)
})

// A workspace's `check` (an app, a package a site added) runs its own unit tests with their
// coverage (scripts/coverage-floor.mjs) after its types and lint: a unit stage too. Under the
// default 3 minutes, a site's app check, at 80 % of it on a calm machine, was stopped with no test
// red as soon as the machine was loaded (16 December 2026).
void test('a workspace check is a unit stage: its limit is the unit tests’ own', () => {
  const runner = readFileSync('tests/run.mjs', 'utf8')
  assert.match(
    runner,
    /\['--dir', workspace\.dir, 'run', 'check'\]\s*,\s*base\s*,\s*UNIT_STAGE_TIMEOUT_MS/,
  )
})

void test('TEST_PATIENCE: without it, the limits stay as they are; with it, they are multiplied', () => {
  // The default of every site: no factor, no effect.
  assert.equal(stagePatience({}), 1)
  for (const value of ['', '0', '1', '0.5', '-3', 'abc', 'Infinity'])
    assert.equal(stagePatience({ TEST_PATIENCE: value }), 1, value)
  // `pnpm test --comme-ci --fois=5` asks for 15.
  assert.equal(stagePatience({ TEST_PATIENCE: '15' }), 15)
  assert.equal(stagePatience({ TEST_PATIENCE: '1.5' }), 1.5)
})

void test('tests/run.mjs multiplies the stage limit and the server deadline by the patience', () => {
  const runner = readFileSync('tests/run.mjs', 'utf8')
  assert.match(runner, /const patience = stagePatience\(process\.env\)/)
  assert.match(runner, /setTimeout\(\(\) => void stop\(child\), timeout \* patience\)/)
  assert.match(runner, /Date\.now\(\) \+ 120000 \* patience/)
})
