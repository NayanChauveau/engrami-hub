/**
 * The suite that runs to the end (tests/run.mjs --au-bout, or TEST_ALL=1): a red stage no longer stops
 * the run; every failure comes at the end, group by group. For a merge train, where one run checks
 * several branches at once and each failure goes back to its own branch. Without the option,
 * nothing changes: the first failure stops the suite, for every site of the kit.
 *
 * The suite's log stays after the run (nœud journal-suite-garde, 7 December 2026: removed with
 * the temporary folder, a stage's detail was lost three times in a lot): the last run's, in the
 * folder's node_modules/.cache (ignored by git: the tree stays clean for a tested commit). Each red
 * stage shows its first error lines, read in its own part of that log.
 * Standard library only.
 */
import { join } from 'node:path'

/** Where the suite writes its log: the last run's only, kept after it. @param {string} root */
export const suiteLogPath = (root) => join(root, 'node_modules', '.cache', 'suite', 'suite.log')

/** node:test's own list of the failed tests, at the end of its output. */
const FAILING = /^✖ failing tests:$/
/**
 * A line a tool starts with when something failed: node:test and Playwright marks, TAP, Jest,
 * an error's name, TypeScript, ESLint, the kit's own scripts.
 */
const STRONG =
  /^(✖|✘|✗|not ok\b|FAIL\b|●|[A-Za-z]*Error\b|Error:|\d+:\d+\s+error\b|[ÉE]chec\b)|\berror TS\d+/
/** Weaker: a word that may say it, when no tool's mark is there. */
const WEAK = /\b(error|errors?:|failed|failure|fail)\b|\bERR_|\b[Éé]chec\b/i
/** A line that says a test passed, whatever its title says (« … and fails »). */
const PASSED = /^(✔|✓|ok\s)/
/** A log line written by the code under test (JSON): its level says nothing of the stage. */
const LOGGED = /^\{/
const COLOUR = /\u001b\[[0-9;]*m/g

/**
 * A stage's first error lines, `max` lines that are not empty: after node:test's list of failures,
 * else from the first line a tool marks as failed, else from the first line with a word of
 * failure (never a passed test nor a log of the code), else the last lines of its output.
 * @param {string} text the stage's part of the log
 * @param {number} [max]
 * @returns {string[]}
 */
export function errorExcerpt(text, max = 8) {
  const lines = text
    .replace(COLOUR, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const failing = lines.findIndex((line) => FAILING.test(line))
  if (failing !== -1) return lines.slice(failing + 1, failing + 1 + max)
  const strong = lines.findIndex((line) => STRONG.test(line))
  const first =
    strong !== -1
      ? strong
      : lines.findIndex((line) => !PASSED.test(line) && !LOGGED.test(line) && WEAK.test(line))
  return first === -1 ? lines.slice(-max) : lines.slice(first, first + max)
}

/**
 * Whether the run goes to the end: `--au-bout` among the runner's own arguments (never after `--`,
 * where they are Playwright's), or TEST_ALL=1.
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} env
 */
export function allMode(argv, env) {
  const separator = argv.indexOf('--')
  const own = separator === -1 ? argv : argv.slice(0, separator)
  return own.includes('--au-bout') || env.TEST_ALL === '1'
}

/**
 * Every failed stage, group by group in the order of the run, each with its excerpt; then where
 * the whole log is, when given.
 * @param {{ groups: string[], name: string, message: string, excerpt?: string[] }[]} failures
 * @param {string} [log]
 */
export function failureSummary(failures, log) {
  const lines = [`${String(failures.length)} étape${failures.length > 1 ? 's' : ''} en échec :`]
  const order = [...new Set(failures.map((failure) => failure.groups.join(', ')))]
  for (const group of order) {
    lines.push(`  ${group}`)
    for (const failure of failures.filter((each) => each.groups.join(', ') === group))
      lines.push(
        `    ✗ ${failure.name} : ${failure.message}`,
        ...(failure.excerpt ?? []).map((line) => `        ${line}`),
      )
  }
  if (log) lines.push(`Journal complet de la suite (le dernier passage, gardé) : ${log}`)
  return lines.join('\n')
}
