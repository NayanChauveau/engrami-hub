// The flaky-test detector (scripts/instables.mjs, règle du porteur, 6 décembre 2026 : « très bonne
// idée »). Each local `pnpm test` writes the result of each browser test to a history, with the
// code it ran on; a test that failed then passed on the same code is flaky, on its own, without
// waiting for CI. A journey seen flaky passes 5 times before a batch, any other 2
// (scripts/moteur.mjs).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  addSightings,
  appendHistory,
  codeFingerprint,
  compactHistory,
  detectFlaky,
  flakyFiles,
  flakyOfRun,
  historyEnv,
  historyTarget,
  localSightings,
  nodeHistoryArgs,
  readEntries,
  readHistory,
} from '../scripts/instables.mjs'
import { FLAKY_RUNS, RUNS, runsFor } from '../scripts/moteur.mjs'
import CiReporter from './support/ci-reporter.mjs'
import { repository } from './support/git-repository'

const result = (title: string, outcome: string, line = 10, file = 'tests/e2e/site.spec.ts') => ({
  title,
  file,
  line,
  outcome,
  duration: 1000,
})

void test('the history keeps each result with its code; a damaged line is skipped', () => {
  const directory = mkdtempSync(join(tmpdir(), 'historique-'))
  try {
    const history = join(directory, 'historique-tests.jsonl')
    assert.deepEqual(readHistory(history), [])
    appendHistory(history, [result('a', 'expected')], {
      code: 'c1',
      at: new Date('2026-12-06T10:00:00Z'),
    })
    appendHistory(history, [result('a', 'unexpected')], {
      code: 'c1',
      at: new Date('2026-12-06T11:00:00Z'),
    })
    rmSync(join(directory, 'nothing'), { force: true })
    const text = readFileSync(history, 'utf8')
    assert.equal(text.trim().split('\n').length, 2)
    assert.deepEqual(
      readHistory(history).map((entry) => [entry.title, entry.outcome, entry.code]),
      [
        ['a', 'expected', 'c1'],
        ['a', 'unexpected', 'c1'],
      ],
    )
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

void test('failed then passed on the same code: flaky; on another code, a real fix or break', () => {
  const at = '2026-12-06T10:00:00.000Z'
  const entries = [
    // Same code, failed then passed: flaky.
    { ...result('panier', 'unexpected', 12), code: 'c1', at },
    { ...result('panier', 'expected', 12), code: 'c1', at },
    // Failed on c1, fixed on c2: not flaky.
    { ...result('compte', 'unexpected', 30), code: 'c1', at },
    { ...result('compte', 'expected', 30), code: 'c2', at },
    // Failed then passed on its retry (CI's outcome « flaky »): flaky.
    { ...result('vente', 'flaky', 8, 'tests/e2e/sale.spec.ts'), code: 'c3', at },
    // Always passing: nothing.
    { ...result('accueil', 'expected', 4), code: 'c1', at },
    { ...result('accueil', 'expected', 4), code: 'c1', at },
  ]
  assert.deepEqual(
    detectFlaky(entries).map((entry) => `${entry.file}:${String(entry.line)} ${entry.title}`),
    ['tests/e2e/sale.spec.ts:8 vente', 'tests/e2e/site.spec.ts:12 panier'],
  )
})

void test('the code a test ran on: tracked files, uncommitted changes and new files', () => {
  const repo = repository()
  try {
    repo.commit('start', { 'src/a.ts': 'a\n', 'tests/e2e/a.spec.ts': 'spec\n' })
    const committed = codeFingerprint(repo.dir)
    assert.match(committed, /^[0-9a-f]{64}$/)
    assert.equal(codeFingerprint(repo.dir), committed, 'stable while nothing changes')
    repo.write({ 'src/a.ts': 'changed\n' })
    const edited = codeFingerprint(repo.dir)
    assert.notEqual(edited, committed)
    repo.write({ 'src/new.ts': 'new\n' })
    assert.notEqual(codeFingerprint(repo.dir), edited)
  } finally {
    repo.cleanup()
  }
})

void test('the journeys seen flaky: by the detector, and the lines of INSTABLES.md to fix', () => {
  const instables = `| Vu le | Où | Test | Passage | État |
| --- | --- | --- | --- | --- |
| 2026-12-03 | tests/e2e/sale.spec.ts:18 | logo | run | corrigé (49c36e9) |
| 2026-12-04 | tests/e2e/site.spec.ts:288 (kit) | comptes | run | à corriger dans le kit |
| 2026-12-04 | scripts/coverage-floor.mjs | coupé | run | à corriger |
`
  const at = '2026-12-06T10:00:00.000Z'
  const history = [
    { ...result('a', 'unexpected', 3, 'tests/e2e/orders.spec.ts'), code: 'c', at },
    { ...result('a', 'expected', 3, 'tests/e2e/orders.spec.ts'), code: 'c', at },
  ]
  assert.deepEqual([...flakyFiles({ history, instables })].sort(), [
    'tests/e2e/orders.spec.ts',
    'tests/e2e/site.spec.ts',
  ])
})

void test('a journey seen flaky passes 5 times, any other 2', () => {
  assert.equal(RUNS, 2)
  assert.equal(FLAKY_RUNS, 5)
  const flaky = new Set(['tests/e2e/orders.spec.ts'])
  assert.equal(runsFor('tests/e2e/orders.spec.ts', flaky), 5)
  assert.equal(runsFor('tests/e2e/site.spec.ts', flaky), 2)
})

void test('a local detection goes to INSTABLES.md once, with its code', () => {
  const empty = `# Tests instables

| Vu le | Où | Test | Passage | État |
| --- | --- | --- | --- | --- |
`
  const sightings = localSightings([
    {
      ...result('panier', 'unexpected', 12),
      code: 'abcdef0123456789',
      at: '2026-12-06T10:00:00.000Z',
    },
  ])
  const once = addSightings(empty, sightings)
  assert.match(
    once,
    /\| 2026-12-06 \| tests\/e2e\/site\.spec\.ts:12 \| panier \(échoué puis réussi sans changement de code\) \| local \(code abcdef0\) \| à corriger \|/,
  )
  assert.equal(addSightings(once, sightings), once)
})

void test('the reporter writes every result for the history when asked (E2E_RESULTS_FILE)', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ci-reporter-'))
  try {
    const resultsFile = join(directory, 'results.json')
    const reporter = new CiReporter({ resultsFile, rootDir: '/repo' })
    reporter.onTestEnd(
      {
        titlePath: () => ['', 'chromium', 'site.spec.ts', 'stable'],
        location: { file: '/repo/tests/e2e/site.spec.ts', line: 8 },
        outcome: () => 'expected',
      },
      { status: 'passed', duration: 1000 },
    )
    reporter.onEnd()
    assert.deepEqual(
      (JSON.parse(readFileSync(resultsFile, 'utf8')) as { file: string; outcome: string }[]).map(
        (entry) => [entry.file, entry.outcome],
      ),
      [['tests/e2e/site.spec.ts', 'expected']],
    )
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

// The history covers the node:test tests too (7 December 2026: browser journeys only until then).
// `pnpm test` asks every runner below it through TEST_HISTORY_* (historyEnv); a runner records
// only in the folder that asked, so a tool's own tests never write the real history.

void test('each result keeps the run it came from; the flaky of a run are those it ran', () => {
  const directory = mkdtempSync(join(tmpdir(), 'historique-'))
  try {
    const history = join(directory, 'historique-tests.jsonl')
    const at = new Date('2026-12-07T10:00:00Z')
    appendHistory(history, [result('panier', 'unexpected', 12)], { code: 'c1', at, run: 'r1' })
    appendHistory(history, [result('panier', 'expected', 12)], { code: 'c1', at, run: 'r2' })
    appendHistory(history, [result('compte', 'unexpected', 30)], { code: 'c1', at, run: 'r2' })
    appendHistory(history, [result('compte', 'expected', 30)], { code: 'c1', at, run: 'r3' })
    const entries = readHistory(history)
    assert.deepEqual(
      entries.map((entry) => entry.run),
      ['r1', 'r2', 'r2', 'r3'],
    )
    assert.deepEqual(
      flakyOfRun(entries, 'r2').map((entry) => entry.title),
      ['panier', 'compte'],
    )
    assert.deepEqual(
      flakyOfRun(entries, 'r1').map((entry) => entry.title),
      ['panier'],
    )
    // Fixed since (seen on 7 December 2026, the dark-mode journey of the kit): flaky on c1, then a
    // run on the fixed code c2 passes. That run says nothing: its own code was never flaky.
    appendHistory(history, [result('panier', 'expected', 12)], { code: 'c2', at, run: 'r4' })
    assert.deepEqual(flakyOfRun(readHistory(history), 'r4'), [])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

void test('no history asked, or a folder outside the one that asked: no reporter', () => {
  const env = historyEnv({ file: '/h.jsonl', code: 'c', run: 'r', root: '/repo' })
  assert.deepEqual(Object.keys(env).sort(), [
    'TEST_HISTORY_CODE',
    'TEST_HISTORY_FILE',
    'TEST_HISTORY_ROOT',
    'TEST_HISTORY_RUN',
  ])
  assert.equal(historyTarget({}, '/repo'), null)
  assert.equal(historyTarget(env, '/ailleurs'), null)
  assert.equal(historyTarget(env, '/repository'), null, 'a folder beside, not inside')
  assert.equal(historyTarget(env, '/repo/mobile')?.root, '/repo', 'an app inside the site')
  assert.deepEqual(historyTarget(env, '/repo'), {
    file: '/h.jsonl',
    code: 'c',
    run: 'r',
    root: '/repo',
  })
  assert.deepEqual(nodeHistoryArgs({}, '/repo'), [])
  assert.deepEqual(nodeHistoryArgs(env, '/ailleurs'), [])
  const args = nodeHistoryArgs(env, '/repo')
  // The usual output stays (its coverage table is read by coverage-floor.mjs), the history beside it.
  assert.deepEqual(args.slice(0, 2), ['--test-reporter=spec', '--test-reporter-destination=stdout'])
  assert.match(args[2] ?? '', /^--test-reporter=.+scripts\/instables\.mjs$/)
})

void test('node:test results go to the history, each with its suite, file, run and code', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'historique-node-')))
  try {
    const history = join(root, 'historique-tests.jsonl')
    mkdirSync(join(root, 'tests'))
    writeFileSync(
      join(root, 'tests', 'a.test.mjs'),
      `import { describe, test } from 'node:test'
describe('groupe', () => {
  test('un', () => {})
  test('deux', () => { throw new Error('rouge') })
})
test('trois', () => {})
test.skip('sauté', () => {})
`,
    )
    // Out of this test's own runner (NODE_TEST_CONTEXT would make the child report to it).
    const { NODE_TEST_CONTEXT: _, ...outer } = process.env
    const env = { ...outer, ...historyEnv({ file: history, code: 'c9', run: 'r9', root }) }
    const done = spawnSync(
      process.execPath,
      [...nodeHistoryArgs(env, root), '--test', 'tests/a.test.mjs'],
      { cwd: root, env, encoding: 'utf8' },
    )
    assert.equal(done.status, 1, 'one test fails')
    assert.match(done.stdout, /groupe/, 'the usual output is still printed')
    assert.deepEqual(
      readHistory(history).map((entry) => [
        entry.file,
        entry.line,
        entry.title,
        entry.outcome,
        entry.code,
        entry.run,
      ]),
      [
        ['tests/a.test.mjs', 3, 'groupe › un', 'expected', 'c9', 'r9'],
        ['tests/a.test.mjs', 4, 'groupe › deux', 'unexpected', 'c9', 'r9'],
        ['tests/a.test.mjs', 6, 'trois', 'expected', 'c9', 'r9'],
      ],
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

const line = (entry: Record<string, unknown>) => `${JSON.stringify(entry)}\n`

void test('the history keeps what proves something: other kinds, failures with their code, durations, a day of passes', () => {
  const directory = mkdtempSync(join(tmpdir(), 'historique-'))
  try {
    const history = join(directory, 'historique-tests.jsonl')
    const now = new Date('2026-12-20T12:00:00Z')
    const at = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString()
    const test = (title: string, outcome: string, code: string, hours: number, extra = {}) =>
      line({ at: at(hours), file: 'tests/a.test.ts', line: 1, title, outcome, code, ...extra })
    writeFileSync(
      history,
      [
        test('passes, old', 'expected', 'c1', 48),
        test('failed then passed', 'expected', 'c1', 48),
        test('failed then passed', 'unexpected', 'c1', 47),
        test('passes, today', 'expected', 'c2', 2),
        test('a journey', 'expected', 'c1', 48, { duration: 1200, file: 'tests/e2e/x.spec.ts' }),
        test('failed, long ago', 'unexpected', 'c0', 24 * 31),
        line({ at: at(24 * 60), kind: 'suite', depot: 'd', commit: 'a'.repeat(40) }),
        line({
          at: at(48),
          kind: 'rodage',
          mode: 'comme-ci',
          file: 'x',
          key: 'k',
          outcome: 'passed',
          runs: 2,
        }),
        '{ damaged\n',
      ].join(''),
    )
    compactHistory(history, now)
    assert.deepEqual(
      readEntries(history).map((entry): string =>
        typeof entry['kind'] === 'string'
          ? entry['kind']
          : `${String(entry['title'])} ${String(entry['outcome'])}`,
      ),
      [
        'failed then passed expected',
        'failed then passed unexpected',
        'passes, today expected',
        'a journey expected',
        'suite',
        'rodage',
      ],
    )
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

void test('a history beyond the size of a string is read line by line, then kept to what proves something', () => {
  // 20 December 2026: 537 Mo of history, beyond the 512 Mo a string of Node holds; every pre-batch
  // of the machine broke on its report of the flaky tests (ERR_STRING_TOO_LONG).
  const directory = mkdtempSync(join(tmpdir(), 'historique-'))
  try {
    const history = join(directory, 'historique-tests.jsonl')
    const old = new Date(Date.now() - 3 * 24 * 3_600_000).toISOString()
    const pass = line({
      at: old,
      file: 'tests/a.test.ts',
      line: 1,
      title: 'passes',
      outcome: 'expected',
      code: 'c1',
    })
    const block = Buffer.from(pass.repeat(Math.ceil((8 * 1024 * 1024) / pass.length)))
    const fd = openSync(history, 'w')
    try {
      for (let written = 0; written < 0x20000000 + 1024 * 1024; written += block.length)
        writeSync(fd, block)
      writeSync(fd, line({ at: old, kind: 'suite', depot: 'd', commit: 'b'.repeat(40) }))
    } finally {
      closeSync(fd)
    }
    assert.deepEqual(
      readEntries(history).map((entry) => String(entry['kind'])),
      ['suite'],
    )
    assert.ok(statSync(history).size < 1024, 'the passes that prove nothing are gone')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
