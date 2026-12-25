// A Playwright reporter for CI (playwright.config.ts adds it when CI is set). Each browser job's
// summary on GitHub shows its counts, its flaky tests (failed, then passed on the one retry CI
// allows), its failures and its slowest tests. tests/run.mjs prints one warning annotation per
// flaky test, which `pnpm test --instables` (scripts/instables.mjs) collects into
// tests/INSTABLES.md: a retry never hides a test that cannot be trusted.
import { appendFileSync, rmSync, writeFileSync } from 'node:fs'
import { relative } from 'node:path'

const cell = (text) =>
  String(text ?? '')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\|/g, '\\|')
    .slice(0, 300)
const seconds = (ms) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`
const firstLine = (text) =>
  String(text ?? '')
    .split('\n')[0]
    ?.trim() ?? ''

/**
 * @typedef {{ title: string, file: string, line: number, outcome: 'expected' | 'unexpected' | 'flaky' | 'skipped', duration: number, error?: string }} Result
 */

/** The job summary, in Markdown. @param {Result[]} results */
export function summary(results, { shard } = {}) {
  const of = (outcome) => results.filter((result) => result.outcome === outcome)
  const flaky = of('flaky')
  const failed = of('unexpected')
  const lines = [
    `### Navigateur${shard ? ` (partie ${shard})` : ''} : ${of('expected').length} réussi, ` +
      `${flaky.length} instable, ${failed.length} en échec`,
    '',
  ]
  const table = (title, rows, withError) => {
    if (!rows.length) return
    lines.push(`#### ${title}`, '', `| Où | Test | Durée |${withError ? ' Erreur |' : ''}`)
    lines.push(`| --- | --- | --- |${withError ? ' --- |' : ''}`)
    for (const row of rows)
      lines.push(
        `| ${row.file}:${row.line} | ${cell(row.title)} | ${seconds(row.duration)} |` +
          (withError ? ` ${cell(row.error)} |` : ''),
      )
    lines.push('')
  }
  table('Instables : échoué puis réussi à la relance (tests/INSTABLES.md)', flaky, true)
  table('En échec', failed, true)
  table('Les plus lents', [...results].sort((a, b) => b.duration - a.duration).slice(0, 10), false)
  return lines.join('\n')
}

/** One GitHub warning annotation per flaky test. @param {Result[]} results */
export const annotations = (results) =>
  results
    .filter((result) => result.outcome === 'flaky')
    .map(
      (result) =>
        `::warning file=${result.file},line=${result.line},title=Test instable::` +
        `${result.title} (échoué puis réussi à la relance : ${firstLine(result.error)})`
          .replace(/%/g, '%25')
          .replace(/\r?\n/g, ' '),
    )

export default class CiReporter {
  /** @param {{ summaryFile?: string, flakyFile?: string, resultsFile?: string, shard?: string, rootDir?: string, currentFile?: string }} [options] */
  constructor(options = {}) {
    this.rootDir = options.rootDir
    this.summaryFile = options.summaryFile ?? process.env['GITHUB_STEP_SUMMARY']
    this.flakyFile = options.flakyFile ?? process.env['E2E_FLAKY_FILE']
    // Every result, for the flaky-test detector's history (tests/run.mjs, scripts/instables.mjs).
    this.resultsFile = options.resultsFile ?? process.env['E2E_RESULTS_FILE']
    this.shard = options.shard ?? process.env['E2E_SHARD']
    // The test running now, for a stage near its time limit (tests/support/ci-summary.mjs).
    this.currentFile = options.currentFile ?? process.env['E2E_CURRENT_FILE']
    /** @type {Map<unknown, Result>} */
    this.results = new Map()
  }

  // Paths from the repository, where tests/run.mjs and CI start Playwright: its config.rootDir is
  // its testDir (tests/e2e), which made every file « site.spec.ts » (seen on 7 December 2026).
  onBegin() {
    this.rootDir ??= process.cwd()
  }

  printsToStdio() {
    return false
  }

  onTestBegin(test) {
    if (!this.currentFile) return
    const [, , ...path] = test.titlePath()
    writeFileSync(
      this.currentFile,
      JSON.stringify({
        title: path.filter(Boolean).join(' › '),
        file: relative(this.rootDir ?? process.cwd(), test.location.file)
          .split('\\')
          .join('/'),
        line: test.location.line,
        since: Date.now(),
      }),
    )
  }

  onTestEnd(test, result) {
    const known = this.results.get(test)
    const [, , ...path] = test.titlePath()
    this.results.set(test, {
      title: path.filter(Boolean).join(' › '),
      file: relative(this.rootDir ?? process.cwd(), test.location.file)
        .split('\\')
        .join('/'),
      line: test.location.line,
      outcome: test.outcome(),
      // A retried test: its attempts add up, its first error stays.
      duration: (known?.duration ?? 0) + result.duration,
      error: known?.error ?? result.error?.message,
    })
  }

  onEnd() {
    if (this.currentFile) rmSync(this.currentFile, { force: true })
    const results = [...this.results.values()]
    if (this.summaryFile) appendFileSync(this.summaryFile, `${summary(results, this)}\n`)
    if (this.flakyFile) writeFileSync(this.flakyFile, JSON.stringify(annotations(results)))
    if (this.resultsFile)
      writeFileSync(
        this.resultsFile,
        JSON.stringify(
          // The duration too: `pnpm test --durees` balances the browser parts with it
          // (tests/support/browser-parts.mjs).
          results.map(({ title, file, line, outcome, duration }) => ({
            title,
            file,
            line,
            outcome,
            duration,
          })),
        ),
      )
  }
}
