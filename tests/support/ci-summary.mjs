// Reading a CI failure without opening the log (8 December 2026: a release lost hours on parts that
// failed or hung without saying where). tests/run.mjs writes, for each CI job, a table of its
// stages (passed, failed, duration) to the job's summary page; the browser parts add their tests
// (tests/support/ci-reporter.mjs: passed, flaky, failed, with durations). A stage that reaches
// 80 % of its time limit says so, with the browser test running at that moment: a hang names its
// test before the limit stops it.
import { existsSync, readFileSync } from 'node:fs'

/** A stage warns once it has used this share of its time limit. */
export const NEAR_LIMIT = 0.8

const duration = (seconds) => {
  const minutes = Math.floor(seconds / 60)
  const rest = (seconds % 60).toFixed(minutes ? 0 : 1).replace('.', ',')
  return minutes ? `${minutes} min ${rest.padStart(2, '0')} s` : `${rest} s`
}
const cell = (text) =>
  String(text ?? '')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\|/g, '\\|')
    .slice(0, 300)

/**
 * @typedef {{ name: string, ok: boolean, seconds: number, message?: string }} StageResult
 */

/**
 * The job summary of a run: one line per stage. @param {StageResult[]} stages
 * @param {{ part?: string }} [options] the CI part (« browser 2/3 », « static »)
 */
export function stagesSummary(stages, { part } = {}) {
  if (!stages.length) return ''
  const failed = stages.filter((stage) => !stage.ok)
  const total = stages.reduce((sum, stage) => sum + stage.seconds, 0)
  const lines = [
    `### ${part ? `Partie ${part}` : 'Suite'} : ${stages.length - failed.length} étape${
      stages.length - failed.length > 1 ? 's' : ''
    } réussie${stages.length - failed.length > 1 ? 's' : ''}, ${failed.length} en échec, ${duration(total)}`,
    '',
    '| Étape | Résultat | Durée |',
    '| --- | --- | --- |',
    ...stages.map(
      (stage) =>
        `| ${cell(stage.name)} | ${stage.ok ? 'réussie' : `**en échec** : ${cell(stage.message)}`} | ${duration(stage.seconds)} |`,
    ),
    '',
  ]
  return lines.join('\n')
}

/**
 * The browser test running now (tests/support/ci-reporter.mjs writes it), or null.
 * @param {string} file
 * @returns {{ title: string, file: string, line: number, since: number } | null}
 */
export function currentTest(file) {
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
  } catch {
    return null
  }
}

/**
 * The warning a stage prints at 80 % of its time limit: a GitHub annotation in CI.
 * @param {{ command: string, limitMs: number, test?: ReturnType<typeof currentTest>, now?: number }} near
 */
export function nearLimitWarning({ command, limitMs, test, now = Date.now() }) {
  const running = test
    ? ` Test en cours : ${test.file}:${String(test.line)} ${test.title} (depuis ${duration(
        Math.max(0, (now - test.since) / 1000),
      )}).`
    : ''
  return `::warning title=Délai bientôt atteint::${command} a utilisé ${Math.round(
    NEAR_LIMIT * 100,
  )} % de ses ${duration(limitMs / 1000)}.${running}`
    .replace(/%/g, '%25')
    .replace(/\r?\n/g, ' ')
}
