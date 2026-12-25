#!/usr/bin/env node
/**
 * Test coverage that does not fall. coverage-floor.json (per site) holds, for each part of the
 * repository, the floor of its line, branch and function coverage. The floor follows the best
 * measure up to CEILING (90 %) and stops there; a check fails only one point (MARGIN) below it,
 * so that a small drop blocks nothing and a real fall does. It never goes down (decided on
 * 3 December 2026: « Plafond à 90 %, marge de 1 point »):
 *
 *   { ".": { "lines": 89.3, "branches": 90.0, "functions": 81.4 },
 *     "mobile": { "command": ["jest", "--coverage", "--coverageReporters=text-summary"],
 *                 "lines": 92.6, "branches": 81.4, "functions": 90.9,
 *                 "tolerance": { "branches": 0.05 } } }
 *
 *   node scripts/coverage-floor.mjs [part…]        runs the tests of each part with coverage and
 *                                                  fails when one of them goes below its floor
 *   node scripts/coverage-floor.mjs --raise [part…]  the same, then raises each floor to what was
 *                                                  measured; never lowers
 *   pnpm test --relever-couverture                 the static group of `pnpm test`, each part
 *                                                  raised (COVERAGE_FLOOR_RAISE=1): measured in
 *                                                  the suite's environment, as the check is
 *
 * The part "." is the site (`node --test` on tests/*.test.ts(x), what the static group runs); the
 * others run their `command` in their own folder (Jest's text-summary or node:test's table are
 * read). Run from a part's folder with no part named, it checks that part (an app's `check`).
 * Floors keep one decimal: a measure passes down to MARGIN and 0.05 below (the rounding), and
 * `tolerance` widens that for a figure that moves by one unit from a run to the next (a branch
 * seen or not depending on timing). Takes the machine's test lock (scripts/test-lock.mjs).
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { nodeHistoryArgs } from './instables.mjs'
import { acquireTestLock } from './test-lock.mjs'

// COVERAGE_FLOOR_ROOT: another repository (the script's own tests).
const root = resolve(
  process.env['COVERAGE_FLOOR_ROOT'] ?? join(dirname(fileURLToPath(import.meta.url)), '..'),
)
const FILE = join(root, 'coverage-floor.json')
export const METRICS = /** @type {const} */ (['lines', 'branches', 'functions'])
/** Where a floor stops rising: above it, more coverage is welcome but never required. */
export const CEILING = 90
/** How far below its floor a measure may fall before the check fails, in points. */
export const MARGIN = 1
const SITE_COMMAND = [
  'node',
  '--import',
  'tsx',
  '--test',
  '--experimental-test-coverage',
  'tests/*.test.ts',
  'tests/*.test.tsx',
]

/**
 * The command a part runs: its own, else the site's. A node:test one adds its results to the
 * flaky-test history when `pnpm test` asks for it here (scripts/instables.mjs, nodeHistoryArgs);
 * another runner (an app's Jest) feeds it through its own reporter.
 * @param {Floor} floor
 * @param {string} cwd
 * @param {Record<string, string | undefined>} [env]
 */
export function commandFor(floor, cwd, env = process.env) {
  const [program = '', ...args] = floor.command ?? SITE_COMMAND
  if (program !== 'node' || !args.includes('--test')) return [program, ...args]
  return [program, ...nodeHistoryArgs(env, cwd), ...args]
}

/**
 * @typedef {{ lines: number, branches: number, functions: number }} Coverage
 * @typedef {Coverage & { command?: string[], tolerance?: Partial<Coverage> }} Floor
 */

/**
 * Coverage totals printed by node:test (« all files | 89.28 | 89.97 | 81.41 ») or by Jest's
 * text-summary reporter (« Lines : 92.6% ( 2711/2927 ) »).
 * @param {string} output
 * @returns {Coverage | null}
 */
export function readCoverage(output) {
  const table = output.match(/all files\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)/)
  if (table)
    return { lines: Number(table[1]), branches: Number(table[2]), functions: Number(table[3]) }
  const figure = (name) => output.match(new RegExp(`^${name}\\s*:\\s*([\\d.]+)%`, 'm'))?.[1]
  const [lines, branches, functions] = ['Lines', 'Branches', 'Functions'].map(figure)
  if (lines === undefined || branches === undefined || functions === undefined) return null
  return { lines: Number(lines), branches: Number(branches), functions: Number(functions) }
}

const round = (value) => Math.round(value * 10) / 10

/**
 * The floor that counts: the one written, never above CEILING (a floor written higher before the
 * ceiling, as an app's 92.5, counts as 90).
 * @param {Floor} floor
 * @param {(typeof METRICS)[number]} metric
 */
export const effectiveFloor = (floor, metric) => Math.min(floor[metric], CEILING)

/**
 * Below this, a measure fails: MARGIN under the floor, rounding and tolerance allowed.
 * @param {Floor} floor
 * @param {(typeof METRICS)[number]} metric
 */
export const threshold = (floor, metric) => round(effectiveFloor(floor, metric) - MARGIN)

/**
 * The figures fallen more than MARGIN below their floor, rounding and tolerance allowed.
 * @param {Coverage} measured
 * @param {Floor} floor
 * @returns {string[]}
 */
export function below(measured, floor) {
  return METRICS.filter(
    (metric) =>
      measured[metric] < threshold(floor, metric) - 0.05 - (floor.tolerance?.[metric] ?? 0) - 1e-9,
  ).map(
    (metric) =>
      `${metric} ${measured[metric]} < ${threshold(floor, metric)}, plancher ${effectiveFloor(floor, metric)}`,
  )
}

/**
 * Whether `pnpm test --relever-couverture` would move a floor: a measure above it, the floor under CEILING.
 * @param {Coverage} measured
 * @param {Floor} floor
 */
export const canRise = (measured, floor) =>
  METRICS.some((metric) => raised(floor, measured)[metric] > floor[metric])

/**
 * The floor raised to what was measured, up to CEILING; never lowered (a floor written above the
 * ceiling stays as it is: it counts as CEILING).
 * @param {Floor} floor
 * @param {Coverage} measured
 * @returns {Floor}
 */
export function raised(floor, measured) {
  const next = { ...floor }
  for (const metric of METRICS)
    next[metric] = Math.max(floor[metric], Math.min(CEILING, round(measured[metric])))
  return next
}

/** Runs a command, its output shown and kept. */
function run(command, cwd) {
  return new Promise((done, reject) => {
    const [program, ...args] = command
    // The tests measured never inherit the request to raise (the tests of this script spawn it).
    const env = { ...process.env, COVERAGE_FLOOR_RAISE: '' }
    const child = spawn(program, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (data) => {
        output += data
        process.stdout.write(data)
      })
    child.on('error', reject)
    child.on('close', (code) => done({ code, output }))
  })
}

async function main() {
  const args = process.argv.slice(2)
  // COVERAGE_FLOOR_RAISE=1 (pnpm test --relever-couverture): each check run by `pnpm test` raises its part,
  // measured as the check measures it (the suite's environment, the same as CI's).
  const raiseAll = args.includes('--raise')
  const raise = raiseAll || process.env['COVERAGE_FLOOR_RAISE'] === '1'
  const floors = /** @type {Record<string, Floor>} */ (JSON.parse(readFileSync(FILE, 'utf8')))
  // Real paths: a folder reached through a link (macOS's /var) is still the same part.
  const here = relative(realpathSync(root), realpathSync(process.cwd())) || '.'
  const named = args.filter((arg) => !arg.startsWith('--'))
  const parts = named.length ? named : raiseAll ? Object.keys(floors) : [here]
  for (const part of parts)
    if (!floors[part]) throw new Error(`Partie inconnue de coverage-floor.json : ${part}`)
  await acquireTestLock({ name: `couverture (${parts.join(', ')})` })
  const failures = []
  const report = []
  for (const part of parts) {
    const floor = floors[part]
    const cwd = join(root, part)
    if (!existsSync(cwd)) throw new Error(`Dossier absent : ${part}`)
    const { code, output } = await run(commandFor(floor, cwd), cwd)
    if (code !== 0) {
      failures.push(`${part} : tests en échec (code ${String(code)})`)
      continue
    }
    const measured = readCoverage(output)
    if (!measured) {
      failures.push(`${part} : couverture introuvable dans la sortie des tests`)
      continue
    }
    const low = below(measured, floor)
    if (low.length) failures.push(`${part} : couverture en baisse (${low.join(', ')})`)
    report.push(
      `${part} : ${METRICS.map((metric) => `${metric} ${measured[metric]} (plancher ${effectiveFloor(floor, metric)}, échec sous ${threshold(floor, metric)})`).join(', ')}`,
    )
    if (raise) floors[part] = raised(floor, measured)
    else if (canRise(measured, floor))
      report.push(`  → en progrès : pnpm test --relever-couverture remonte le plancher de ${part}.`)
  }
  console.log(`\nCouverture\n${report.join('\n')}`)
  if (failures.length) {
    console.error(
      `\n${failures.join('\n')}\nUne baisse se corrige par des tests, jamais en baissant le plancher.`,
    )
    process.exitCode = 1
    return
  }
  if (raise) {
    writeFileSync(FILE, `${JSON.stringify(floors, null, 2)}\n`)
    console.log('coverage-floor.json remonté.')
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
