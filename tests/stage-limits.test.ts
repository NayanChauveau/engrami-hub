// tests/run.mjs stops a stage that runs too long. The unit tests with their coverage took more than
// the default 3 minutes on GitHub's 4-core runner (run 47308235501, 4 December 2026) while they
// took 39 s on a 14-core Mac: their limit is their own, and it fits inside the CI job.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  BUILD_STAGE_TIMEOUT_MS,
  STAGE_TIMEOUT_MS,
  UNIT_STAGE_TIMEOUT_MS,
  stagePatience,
} from './support/stage-limits.mjs'

const minutes = (ms: number) => ms / 60_000

const quality = () => {
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8')
  const start = ci.indexOf('\n  quality:')
  return ci.slice(start, ci.indexOf('\n  modules:', start))
}

// The unit stage was stopped at its 12 minutes on GitHub's runner on 30 December 2026, every test
// green until then, in a static job allowed 20: the limit caught a slow runner, not a stage that
// hangs. It now takes the static job's whole time but the room the job needs to install.
void test('the unit tests with coverage get the static job’s time, less the room to install', () => {
  assert.ok(minutes(UNIT_STAGE_TIMEOUT_MS) >= 2 * minutes(STAGE_TIMEOUT_MS))
  const job = Number(/timeout-minutes: (\d+)/.exec(quality())?.[1])
  // Checkout, pnpm and node, then pnpm install: about a minute and a half on GitHub's runner.
  const install = job - minutes(UNIT_STAGE_TIMEOUT_MS)
  assert.ok(install >= 3 && install <= 5, `${minutes(UNIT_STAGE_TIMEOUT_MS)} min in ${job} min`)
  // A slow runner still fits: the unit stage took up to 12 min on GitHub's runner.
  assert.ok(minutes(UNIT_STAGE_TIMEOUT_MS) >= 2 * 12, `${minutes(UNIT_STAGE_TIMEOUT_MS)} min`)
})

// The same day, `pnpm lint` was stopped at the default 3 minutes in the other static job: on a slow
// runner, types and lint take over 3 minutes. Every stage gets three times that, inside the job.
void test('a default stage (types, lint) has room for a slow runner, inside the CI job', () => {
  const job = Number(/timeout-minutes: (\d+)/.exec(quality())?.[1])
  assert.ok(minutes(STAGE_TIMEOUT_MS) >= 3 * 3, `${minutes(STAGE_TIMEOUT_MS)} min`)
  assert.ok(minutes(STAGE_TIMEOUT_MS) <= job - 5, `${minutes(STAGE_TIMEOUT_MS)} min in ${job} min`)
})

// The same day again, `pnpm build` (the production build of a browser part) was stopped at a 5
// minutes written in tests/run.mjs. A build and the Lighthouse stage get their own limit, inside
// the job, and no stage limit is written as a number in the runner: it is one of these constants.
void test('a build has room for a slow runner, inside the CI job', () => {
  const job = Number(/timeout-minutes: (\d+)/.exec(quality())?.[1])
  assert.ok(minutes(BUILD_STAGE_TIMEOUT_MS) >= 3 * 5, `${minutes(BUILD_STAGE_TIMEOUT_MS)} min`)
  assert.ok(minutes(BUILD_STAGE_TIMEOUT_MS) <= job - 5, `${minutes(BUILD_STAGE_TIMEOUT_MS)} min`)
  const runner = readFileSync('tests/run.mjs', 'utf8')
  assert.match(runner, /\['build'\],[\s\S]{0,400}?BUILD_STAGE_TIMEOUT_MS,\s*\)/)
  assert.match(runner, /tests\/performance\.ts'\],[\s\S]{0,400}?BUILD_STAGE_TIMEOUT_MS,\s*\)/)
})

void test('tests/run.mjs writes no stage limit as a number', () => {
  const runner = readFileSync('tests/run.mjs', 'utf8')
  // A number alone on its line as an argument of run(…), or last on a one-line run(…).
  const literal = runner
    .split('\n')
    .filter((line) => /^\s*[\d_]{4,},?\s*$/.test(line) || /\brun\(.*,\s*[\d_]{4,}\s*\)/.test(line))
  assert.deepEqual(literal, [])
})

// The quality jobs run side by side: one red must not cancel the others, so a run gives every red
// at once.
void test('one red quality job does not cancel the others', () => {
  assert.match(quality(), /^ {6}fail-fast: false$/m)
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
