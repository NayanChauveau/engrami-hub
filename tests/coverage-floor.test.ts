// Test coverage that does not fall: a floor up to 90 %, one point of margin (scripts/coverage-floor.mjs).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import {
  CEILING,
  MARGIN,
  METRICS,
  below,
  canRise,
  commandFor,
  raised,
  readCoverage,
} from '../scripts/coverage-floor.mjs'
import { historyEnv } from '../scripts/instables.mjs'

const script = resolve('scripts/coverage-floor.mjs')

void test('the totals of node:test and of Jest are read', () => {
  assert.deepEqual(
    readCoverage(
      'ℹ  tokens.ts | 100.00 | 100.00 | 100.00 |\nℹ all files              |  99.51 |    97.08 |   98.54 | \n',
    ),
    { lines: 99.51, branches: 97.08, functions: 98.54 },
  )
  assert.deepEqual(
    readCoverage(
      '=== Coverage summary ===\nStatements   : 92.1% ( 1/2 )\nBranches     : 80.99% ( 2403/2967 )\nFunctions    : 90.38% ( 902/998 )\nLines        : 92.49% ( 2722/2943 )\n',
    ),
    { lines: 92.49, branches: 80.99, functions: 90.38 },
  )
  assert.equal(readCoverage('Tests: 302 passed'), null)
})

void test('a small drop passes, a fall of more than one point fails', () => {
  assert.equal(CEILING, 90)
  assert.equal(MARGIN, 1)
  const floor = { lines: 89.5, branches: 81.0, functions: 85.4 }
  // 0.2 below the floor (a merge without its tests): nothing blocks.
  assert.deepEqual(below({ lines: 89.27, branches: 80.5, functions: 84.4 }, floor), [])
  // The rounding still counts: 88.46 is 88.5 once rounded.
  assert.deepEqual(below({ lines: 88.46, branches: 79.96, functions: 84.4 }, floor), [])
  assert.deepEqual(below({ lines: 88.4, branches: 79.94, functions: 84.3 }, floor), [
    'lines 88.4 < 88.5, plancher 89.5',
    'branches 79.94 < 80, plancher 81',
    'functions 84.3 < 84.4, plancher 85.4',
  ])
  // One branch seen or not depending on timing: the app's tolerance, on top of the margin.
  assert.deepEqual(
    below(
      { lines: 89.5, branches: 79.92, functions: 85.4 },
      { ...floor, tolerance: { branches: 0.05 } },
    ),
    [],
  )
})

void test('above 90 %, a floor counts as 90: the check fails under 89 only', () => {
  const app = { lines: 92.5, branches: 81, functions: 90.4 }
  assert.deepEqual(below({ lines: 89.2, branches: 81, functions: 89.1 }, app), [])
  assert.deepEqual(below({ lines: 88.9, branches: 81, functions: 88.9 }, app), [
    'lines 88.9 < 89, plancher 90',
    'functions 88.9 < 89, plancher 90',
  ])
})

void test('raising keeps one decimal, stops at 90 and never lowers a floor', () => {
  assert.deepEqual(
    raised(
      { lines: 88.7, branches: 89.9, functions: 81.1 },
      { lines: 89.26, branches: 89.8, functions: 81.1 },
    ),
    { lines: 89.3, branches: 89.9, functions: 81.1 },
  )
  // Up to the ceiling, not beyond; a floor written above it before stays as written.
  assert.deepEqual(
    raised(
      { lines: 89.6, branches: 92.5, functions: 85 },
      { lines: 97.4, branches: 99, functions: 90.04 },
    ),
    { lines: 90, branches: 92.5, functions: 90 },
  )
  assert.equal(
    canRise({ lines: 95, branches: 95, functions: 95 }, { lines: 90, branches: 92, functions: 90 }),
    false,
  )
  assert.equal(
    canRise(
      { lines: 89.3, branches: 80, functions: 80 },
      { lines: 89.2, branches: 81, functions: 81 },
    ),
    true,
  )
})

void test('every part of coverage-floor.json has its three floors', () => {
  const floors = JSON.parse(readFileSync('coverage-floor.json', 'utf8')) as Record<
    string,
    Record<string, unknown>
  >
  assert.ok(floors['.'], 'the site')
  for (const [part, floor] of Object.entries(floors))
    for (const metric of METRICS) assert.equal(typeof floor[metric], 'number', `${part} ${metric}`)
})

void test('the check fails on a drop, says when to raise, and --raise never lowers', () => {
  const root = mkdtempSync(join(tmpdir(), 'plancher-'))
  try {
    // A part whose « tests » print a node:test coverage table, or fail.
    const part = (lines: number, code = 0) => ({
      command: [
        process.execPath,
        '-e',
        `console.log('ℹ all files | ${String(lines)} | 90.00 | 80.00 |'); process.exit(${String(code)})`,
      ],
      lines: 90,
      branches: 90,
      functions: 80,
    })
    const write = (floors: object) => {
      writeFileSync(join(root, 'coverage-floor.json'), JSON.stringify(floors))
    }
    const check = (...args: string[]) =>
      spawnSync(process.execPath, [script, ...args], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, COVERAGE_FLOOR_ROOT: root, TEST_SUITE_LOCK: 'off' },
      })
    const floors = () =>
      JSON.parse(readFileSync(join(root, 'coverage-floor.json'), 'utf8')) as Record<
        string,
        { lines: number }
      >
    mkdirSync(join(root, 'autre'))
    write({ '.': { ...part(89.26), lines: 88 }, autre: part(90) })
    const ahead = check('.')
    assert.equal(ahead.status, 0, ahead.stderr)
    assert.match(ahead.stdout, /en progrès : pnpm test --relever-couverture/)
    assert.match(ahead.stdout, /lines 89\.26 \(plancher 88, échec sous 87\)/)
    const raised = check('--raise')
    assert.equal(raised.status, 0, raised.stderr)
    assert.equal(floors()['.']?.lines, 89.3)
    assert.equal(floors()['autre']?.lines, 90)
    // At the ceiling, a higher measure has nothing to raise.
    write({ '.': part(97) })
    assert.doesNotMatch(check().stdout, /en progrès/)
    // 0.1 under the floor: passes; more than a point under it: fails.
    write({ '.': part(89.9) })
    assert.equal(check().status, 0)
    write({ '.': part(88.9) })
    const drop = check()
    assert.equal(drop.status, 1)
    assert.match(drop.stderr, /\. : couverture en baisse \(lines 88\.9 < 89, plancher 90\)/)
    write({ '.': part(95, 1) })
    assert.match(check().stderr, /\. : tests en échec/)
    write({ '.': part(95), absente: part(95) })
    assert.match(check('absente').stderr, /Dossier absent : absente/)
    write({ '.': { ...part(95), command: [process.execPath, '-e', 'console.log("rien")'] } })
    assert.match(check().stderr, /\. : couverture introuvable/)
    const unknown = check('nulle-part')
    assert.equal(unknown.status, 1)
    assert.match(unknown.stderr, /Partie inconnue/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('COVERAGE_FLOOR_RAISE raises the part checked, as pnpm test measures it', () => {
  const root = mkdtempSync(join(tmpdir(), 'plancher-'))
  try {
    const command = [process.execPath, '-e', "console.log('ℹ all files | 89.04 | 90 | 80 |')"]
    writeFileSync(
      join(root, 'coverage-floor.json'),
      JSON.stringify({ '.': { command, lines: 88, branches: 90, functions: 80 } }),
    )
    const raised = spawnSync(process.execPath, [script], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        COVERAGE_FLOOR_ROOT: root,
        TEST_SUITE_LOCK: 'off',
        COVERAGE_FLOOR_RAISE: '1',
      },
    })
    assert.equal(raised.status, 0, raised.stderr)
    const floors = JSON.parse(readFileSync(join(root, 'coverage-floor.json'), 'utf8')) as Record<
      string,
      { lines: number }
    >
    assert.equal(floors['.']?.lines, 89)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('the site’s node:test tests add to the flaky-test history when pnpm test asks', () => {
  const env = historyEnv({ file: '/h.jsonl', code: 'c', run: 'r', root: '/repo' })
  const plain = commandFor({ lines: 1, branches: 1, functions: 1 }, '/repo', {})
  assert.equal(plain[0], 'node')
  assert.ok(!plain.some((arg) => arg.includes('instables.mjs')))
  const asked = commandFor({ lines: 1, branches: 1, functions: 1 }, '/repo', env)
  assert.ok(asked.some((arg) => arg.includes('instables.mjs')))
  assert.deepEqual(asked.slice(-2), plain.slice(-2), 'the same tests')
  // A part's own node:test (a package) too, in its folder inside the site's.
  const shared = ['node', '--import', 'tsx', '--test', 'test/*.test.ts']
  const own = { lines: 1, branches: 1, functions: 1, command: shared }
  assert.ok(
    commandFor(own, '/repo/packages/shared', env).some((arg) => arg.includes('instables.mjs')),
  )
  // Another runner (an app's Jest) keeps its command: it has its own reporter.
  const jest = ['jest', '--coverage']
  assert.deepEqual(
    commandFor({ lines: 1, branches: 1, functions: 1, command: jest }, '/repo', env),
    jest,
  )
})
