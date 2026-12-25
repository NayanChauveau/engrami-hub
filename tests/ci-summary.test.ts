// tests/support/ci-summary.mjs: a CI job's summary lists its stages (passed, failed, duration), and
// a stage at 80 % of its limit names the browser test running then (8 December 2026: a browser
// part hung, and only the log, read afterwards, said where).
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import CiReporter from './support/ci-reporter.mjs'
import { NEAR_LIMIT, currentTest, nearLimitWarning, stagesSummary } from './support/ci-summary.mjs'

void test('the summary has one line per stage, its result and its duration', () => {
  const text = stagesSummary(
    [
      { name: 'Types et lint', ok: true, seconds: 42.3 },
      { name: 'Navigateur | parcours', ok: false, seconds: 754, message: 'node … : SIGTERM\nfin' },
    ],
    { part: 'browser 2/3' },
  )
  assert.match(text, /^### Partie browser 2\/3 : 1 étape réussie, 1 en échec, 13 min 16 s$/m)
  assert.match(text, /\| Types et lint \| réussie \| 42,3 s \|/)
  // A cell never breaks the table.
  assert.match(
    text,
    /\| Navigateur \\\| parcours \| \*\*en échec\*\* : node … : SIGTERM fin \| 12 min 34 s \|/,
  )
  assert.equal(stagesSummary([]), '')
})

void test('at 80 % of its limit, a stage names the browser test running', () => {
  assert.equal(NEAR_LIMIT, 0.8)
  const warning = nearLimitWarning({
    command: 'node node_modules/@playwright/test/cli.js test --shard=2/3',
    limitMs: 10 * 60_000,
    test: { title: 'sale.spec.ts › achat', file: 'tests/e2e/sale.spec.ts', line: 18, since: 0 },
    now: 95_000,
  })
  assert.equal(
    warning,
    '::warning title=Délai bientôt atteint::node node_modules/@playwright/test/cli.js test --shard=2/3 a utilisé 80 %25 de ses 10 min 00 s. Test en cours : tests/e2e/sale.spec.ts:18 sale.spec.ts › achat (depuis 1 min 35 s).',
  )
  assert.doesNotMatch(
    nearLimitWarning({ command: 'pnpm test tests/a.test.ts', limitMs: 1000 }),
    /Test en cours/,
  )
})

void test('the reporter says which test runs, and forgets it at the end', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ci-summary-'))
  try {
    const currentFile = join(directory, 'current.json')
    const reporter = new CiReporter({ currentFile, rootDir: '/repo' })
    reporter.onTestBegin({
      titlePath: () => ['', 'chromium', 'site.spec.ts', 'CSP'],
      location: { file: '/repo/tests/e2e/site.spec.ts', line: 8 },
    })
    const running = currentTest(currentFile)
    assert.ok(running)
    assert.equal(running.file, 'tests/e2e/site.spec.ts')
    assert.equal(running.line, 8)
    assert.equal(running.title, 'site.spec.ts › CSP')
    reporter.onEnd()
    assert.equal(existsSync(currentFile), false)
    assert.equal(currentTest(currentFile), null)
    writeFileSync(currentFile, '{pas du json')
    assert.equal(currentTest(currentFile), null)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

void test('the runner writes the stages to the summary and warns near a limit', () => {
  const runner = readFileSync('tests/run.mjs', 'utf8')
  assert.match(runner, /stagesSummary\(stageResults/)
  assert.match(runner, /timeout \* patience \* NEAR_LIMIT/)
  // Each browser part names its own running test (tests/support/browser-parts.mjs).
  assert.match(runner, /E2E_CURRENT_FILE: currentFile/)
  assert.match(runner, /currentTest\(env\.E2E_CURRENT_FILE \?\? currentTestFile\)/)
  // CI keeps the traces and screenshots of a failed browser part (ci.yml, upload-artifact).
  assert.match(runner, /E2E_OUTPUT_DIR: process\.env\.E2E_REPORT_DIR \|\|/)
  const config = readFileSync('playwright.config.ts', 'utf8')
  assert.match(config, /trace: ci \? 'on-first-retry' : 'off'/)
  assert.match(config, /screenshot: ci \? 'only-on-failure' : 'off'/)
})
