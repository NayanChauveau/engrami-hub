// tests/support/ci-reporter.mjs: in CI, a browser test that fails then passes on its retry is
// shown in the job summary and as an annotation (`pnpm test --instables` collects them into
// tests/INSTABLES.md), never hidden by the retry.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import CiReporter, { annotations, summary } from './support/ci-reporter.mjs'

const stable = {
  title: 'site.spec.ts › CSP',
  file: 'tests/e2e/site.spec.ts',
  line: 8,
  outcome: 'expected' as const,
  duration: 4_900,
}
const results = [
  {
    title: 'site.spec.ts › « Comptes de test » : adresse vérifiée à l’enregistrement',
    file: 'tests/e2e/site.spec.ts',
    line: 286,
    outcome: 'flaky' as const,
    duration: 52_900,
    error: 'expect(locator).toBeAttached() failed\nLocator: getByText(…)',
  },
  {
    title: 'sale.spec.ts › achat par lien',
    file: 'tests/e2e/sale.spec.ts',
    line: 18,
    outcome: 'unexpected' as const,
    duration: 46_300,
    error: 'Expected: < 2\nReceived: 7.5',
  },
  stable,
]

void test('the summary names flaky and failed tests first, then the slowest', () => {
  const text = summary(results, { shard: '2/3' })
  assert.match(text, /^### Navigateur \(partie 2\/3\) : 1 réussi, 1 instable, 1 en échec/m)
  assert.match(text, /#### Instables : échoué puis réussi à la relance/)
  assert.match(text, /\| tests\/e2e\/site\.spec\.ts:286 \| site\.spec\.ts › « Comptes de test »/)
  assert.match(text, /expect\(locator\)\.toBeAttached\(\) failed/)
  assert.match(text, /#### En échec/)
  assert.match(text, /\| tests\/e2e\/sale\.spec\.ts:18 \|/)
  assert.match(text, /#### Les plus lents/)
  assert.match(text, /52,9 s/)
  // A table cell never breaks the table.
  assert.doesNotMatch(text, /failed\nLocator/)
})

void test('a clean run says so in one line', () => {
  const text = summary([stable], {})
  assert.match(text, /^### Navigateur : 1 réussi, 0 instable, 0 en échec/)
  assert.doesNotMatch(text, /Instables/)
})

void test('one warning annotation per flaky test, on its file and line', () => {
  assert.deepEqual(annotations(results), [
    '::warning file=tests/e2e/site.spec.ts,line=286,title=Test instable::site.spec.ts › « Comptes de test » : adresse vérifiée à l’enregistrement (échoué puis réussi à la relance : expect(locator).toBeAttached() failed)',
  ])
})

void test('the reporter writes the summary and the flaky list for tests/run.mjs', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ci-reporter-'))
  try {
    const summaryFile = join(directory, 'summary.md')
    const flakyFile = join(directory, 'flaky.json')
    const reporter = new CiReporter({ summaryFile, flakyFile, shard: '1/2', rootDir: '/repo' })
    const testCase = (title: string, outcome: string, line: number) => ({
      titlePath: () => ['', 'chromium', 'site.spec.ts', title],
      location: { file: '/repo/tests/e2e/site.spec.ts', line },
      outcome: () => outcome,
    })
    reporter.onTestEnd(testCase('stable', 'expected', 8), { status: 'passed', duration: 1000 })
    const flaky = testCase('instable', 'flaky', 30)
    reporter.onTestEnd(flaky, {
      status: 'failed',
      duration: 2000,
      error: { message: 'Timeout 20000ms' },
    })
    reporter.onTestEnd(flaky, { status: 'passed', duration: 1500 })
    reporter.onEnd()
    assert.match(readFileSync(summaryFile, 'utf8'), /1 réussi, 1 instable, 0 en échec/)
    assert.deepEqual(JSON.parse(readFileSync(flakyFile, 'utf8')), [
      '::warning file=tests/e2e/site.spec.ts,line=30,title=Test instable::site.spec.ts › instable (échoué puis réussi à la relance : Timeout 20000ms)',
    ])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

// Seen on 7 December 2026 in the detector's history: every journey noted « site.spec.ts », not
// « tests/e2e/site.spec.ts ». Playwright's rootDir is its testDir (tests/e2e): the paths are the
// repository's, where tests/run.mjs starts Playwright, so that the journeys seen flaky get their
// 5 passes (rodage) and an annotation lands on its file.
void test('the file of a result is the repository’s path, not one under Playwright’s testDir', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ci-reporter-'))
  try {
    const resultsFile = join(directory, 'results.json')
    const reporter = new CiReporter({ resultsFile })
    // Playwright's config.rootDir (tests/e2e) is no longer read.
    reporter.onBegin()
    reporter.onTestEnd(
      {
        titlePath: () => ['', 'chromium', 'site.spec.ts', 'mode sombre'],
        location: { file: join(process.cwd(), 'tests', 'e2e', 'site.spec.ts'), line: 108 },
        outcome: () => 'flaky',
      },
      { status: 'passed', duration: 1000 },
    )
    reporter.onEnd()
    assert.deepEqual(
      (JSON.parse(readFileSync(resultsFile, 'utf8')) as { file: string }[]).map((r) => r.file),
      ['tests/e2e/site.spec.ts'],
    )
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
