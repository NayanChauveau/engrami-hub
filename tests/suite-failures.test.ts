// The suite that runs to the end (tests/run.mjs --au-bout): in a lot, a red group no longer stops the
// run; every failure comes at the end, group by group. Without the option, nothing changes: the
// first failure stops the suite, as before, for every site of the kit.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { allMode, errorExcerpt, failureSummary, suiteLogPath } from './support/suite-failures.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

void test('to the end only when asked: --au-bout or TEST_ALL=1; by default, the first failure stops', () => {
  assert.equal(allMode(['node', 'tests/run.mjs'], {}), false)
  assert.equal(allMode(['node', 'tests/run.mjs', '--group=web'], {}), false)
  assert.equal(allMode(['node', 'tests/run.mjs', '--au-bout'], {}), true)
  assert.equal(allMode(['node', 'tests/run.mjs'], { TEST_ALL: '1' }), true)
  // After `--`, the words are Playwright's, never the runner's.
  assert.equal(allMode(['node', 'tests/run.mjs', '--', '--au-bout'], {}), false)
})

void test('--tout, which read as « the full suite », is refused with its new name (153, 11 December 2026)', () => {
  // It meant « go to the end », not « run everything » (--complet): renamed --au-bout.
  assert.equal(allMode(['node', 'tests/run.mjs', '--tout'], {}), false)
  const run = spawnSync(process.execPath, [join(root, 'tests/run.mjs'), '--tout'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, CI: '1' },
  })
  assert.equal(run.status, 2)
  assert.match(run.stderr, /--tout s’appelle --au-bout/)
  assert.match(run.stderr, /--complet/)
})

void test('every failure at the end, group by group, in the order of the run', () => {
  const text = failureSummary([
    {
      groups: ['static'],
      name: 'Types générés, TypeScript et lint',
      message: 'pnpm lint failed (1)',
    },
    { groups: ['database'], name: 'Intégration PostgreSQL', message: 'node failed (1)' },
    { groups: ['static'], name: 'Scripts de déploiement', message: 'bash failed (2)' },
  ])
  assert.equal(
    text,
    [
      '3 étapes en échec :',
      '  static',
      '    ✗ Types générés, TypeScript et lint : pnpm lint failed (1)',
      '    ✗ Scripts de déploiement : bash failed (2)',
      '  database',
      '    ✗ Intégration PostgreSQL : node failed (1)',
    ].join('\n'),
  )
  assert.equal(
    failureSummary([{ groups: ['web'], name: 'Pages', message: 'x' }]).split('\n')[0],
    '1 étape en échec :',
  )
})

void test('the runner records a stage’s failure and goes on in --au-bout, and rethrows it otherwise', () => {
  const runner = readFileSync(join(root, 'tests/run.mjs'), 'utf8')
  assert.match(runner, /const all = allMode\(process\.argv, process\.env\)/)
  assert.match(runner, /if \(!all\) throw error/)
  assert.match(runner, /failures\.push\(/)
  assert.match(runner, /failureSummary\(failures, logPath\)/)
})

// Nœud journal-suite-garde (7 December 2026, lot 2026-12-07-1): the step « Navigateur » fell three
// times in a row and its detail was lost each time, the log removed with the temporary folder.
// The last suite's log stays in the folder (ignored by git, so the tree stays clean for
// the engine), and each red stage shows its first error lines in the summary.
void test('the first error lines of a stage, from its part of the log', () => {
  const log = [
    '> next dev',
    'ready on http://127.0.0.1:4100',
    '  ✓ accueil (1.2s)',
    '  ✘ 3 [chromium] › tests/e2e/site.spec.ts:108:5 › mode sombre',
    '    Error: expect(locator).toHaveAttribute(expected) failed',
    '    Expected: "dark"',
    '    Received: "light"',
    '',
    '      at tests/e2e/site.spec.ts:120:7',
    '  1 failed',
    '  40 passed',
  ].join('\n')
  assert.deepEqual(errorExcerpt(log, 4), [
    '✘ 3 [chromium] › tests/e2e/site.spec.ts:108:5 › mode sombre',
    'Error: expect(locator).toHaveAttribute(expected) failed',
    'Expected: "dark"',
    'Received: "light"',
  ])
  // A passing test whose title says « failed » is no error (seen on the kit's static group).
  const unit = [
    '✔ a failed visitor deletion names the Better Auth id, never the address, and fails (1.7ms)',
    'ok 12 - the sweep keeps going past a failure',
    '✖ échec voulu pour essayer le journal gardé (0.6ms)',
    '  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:',
  ].join('\n')
  assert.deepEqual(errorExcerpt(unit, 2), [
    '✖ échec voulu pour essayer le journal gardé (0.6ms)',
    'AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:',
  ])
  // A noisy run (the kit's static group, 7 December 2026): logs of passing tests at the error level
  // come first; node:test's own list of failures is what counts.
  const noisy = [
    '{"level":"error","msg":"commerce_request_failed","err":{"type":"OrderError"}}',
    '✔ a webhook that fails for an unexpected reason is reported (0.4ms)',
    'ℹ fail 1',
    '✖ failing tests:',
    '',
    'test at tests/zz.test.ts:3:6',
    '✖ échec voulu (0.6ms)',
    '  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:',
  ].join('\n')
  assert.deepEqual(errorExcerpt(noisy, 3), [
    'test at tests/zz.test.ts:3:6',
    '✖ échec voulu (0.6ms)',
    'AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:',
  ])
  // TypeScript and ESLint, by their own marks.
  assert.deepEqual(
    errorExcerpt('Generating route types...\ntests/a.ts(202,30): error TS2353: Object literal', 1),
    ['tests/a.ts(202,30): error TS2353: Object literal'],
  )
  assert.deepEqual(
    errorExcerpt('/repo/scripts/a.mjs\n  21:1  error  Unused eslint-disable directive', 1),
    ['21:1  error  Unused eslint-disable directive'],
  )
  // No line that looks like an error: the end of the stage's output.
  assert.deepEqual(errorExcerpt('a\nb\nc\nd', 2), ['c', 'd'])
  assert.deepEqual(errorExcerpt('', 3), [])
})

void test('each red stage with its excerpt under it, then where the whole log is', () => {
  const text = failureSummary(
    [
      {
        groups: ['browser'],
        name: 'Navigateur',
        message: 'node … : 1',
        excerpt: ['✘ mode sombre', 'Error: failed'],
      },
      { groups: ['static'], name: 'Lint', message: 'pnpm lint : 1' },
    ],
    '/repo/node_modules/.cache/suite/suite.log',
  )
  assert.equal(
    text,
    [
      '2 étapes en échec :',
      '  browser',
      '    ✗ Navigateur : node … : 1',
      '        ✘ mode sombre',
      '        Error: failed',
      '  static',
      '    ✗ Lint : pnpm lint : 1',
      'Journal complet de la suite (le dernier passage, gardé) : /repo/node_modules/.cache/suite/suite.log',
    ].join('\n'),
  )
})

void test('the log is kept in the folder, under node_modules/.cache, never in the temporary folder', () => {
  assert.equal(suiteLogPath('/repo'), '/repo/node_modules/.cache/suite/suite.log')
  const runner = readFileSync(join(root, 'tests/run.mjs'), 'utf8')
  assert.match(runner, /const logPath = suiteLogPath\(/)
  assert.doesNotMatch(runner, /logPath = join\(directory/)
  // Each failure keeps its excerpt, from where its stage began in the log.
  assert.match(runner, /excerpt: errorExcerpt\(/)
})
