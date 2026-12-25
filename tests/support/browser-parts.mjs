// The browser journeys in parts of equal duration (nœud parite-ci-et-mac, 8 December 2026): CI
// runs the browser group as BROWSER_SHARDS jobs, `pnpm test` here as as many parts side by side.
// Playwright's own --shard cuts by number of tests, in file order: one part of a site's suite took
// over 10 minutes in CI while the two others took 7. Here, each journey file weighs its measured
// duration (tests/e2e/durees.json, per site, written by `pnpm test --durees --ecrire`), and the heaviest
// files go first to the lightest part. Every part computes the same split from the same files, so
// the CI jobs never need to talk to each other.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { historyFile, readHistory } from '../../scripts/instables.mjs'
import { BROWSER_SHARDS } from '../../scripts/moteur.mjs'

/** Where the journeys are (playwright.config.ts, testDir). */
export const JOURNEYS_DIR = 'tests/e2e'
/** The measured duration of each journey file, in seconds (per site). */
export const DURATIONS_FILE = join(JOURNEYS_DIR, 'durees.json')
/** A journey with no measure yet weighs this, unless others were measured (their median). */
const DEFAULT_SECONDS = 30

/**
 * The journey files under `dir`, as paths from it, sorted.
 * @param {string} root the site's folder
 * @returns {string[]}
 */
export function journeyFiles(root, dir = JOURNEYS_DIR) {
  const base = join(root, dir)
  if (!existsSync(base)) return []
  /** @type {string[]} */
  const found = []
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.spec.ts'))
        found.push(relative(base, path).split('\\').join('/'))
    }
  }
  walk(base)
  return found.sort()
}

/**
 * The measured durations, in seconds: an empty map without the file. A wrong file fails, rather
 * than splitting the suite by guess without anyone knowing.
 * @param {string} root
 * @returns {Record<string, number>}
 */
export function readDurations(root, file = DURATIONS_FILE) {
  const path = join(root, file)
  if (!existsSync(path)) return {}
  const value = JSON.parse(readFileSync(path, 'utf8'))
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`${file} : un objet { "fichier.spec.ts": secondes }`)
  for (const [name, seconds] of Object.entries(value))
    if (!(typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0))
      throw new Error(`${file} : « ${name} » doit valoir un nombre de secondes`)
  return value
}

/** @param {number[]} values */
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/**
 * The files split in `total` parts of near equal duration: longest first, each to the part with
 * the least so far (the first such part on a tie, then names in order: the same split everywhere).
 * @param {string[]} files
 * @param {Record<string, number>} durations seconds by file; a file without one weighs the median
 * @param {number} total
 * @returns {{ files: string[], seconds: number }[]}
 */
export function splitByDuration(files, durations, total) {
  if (!(Number.isInteger(total) && total > 0))
    throw new Error(`Nombre de parts invalide : ${total}`)
  const known = files.map((file) => durations[file]).filter((value) => value !== undefined)
  const fallback = known.length ? median(known) : DEFAULT_SECONDS
  const weighed = files
    .map((file) => ({ file, seconds: durations[file] ?? fallback }))
    .sort((a, b) => b.seconds - a.seconds || a.file.localeCompare(b.file))
  const parts = Array.from({ length: total }, () => ({
    files: /** @type {string[]} */ ([]),
    seconds: 0,
  }))
  for (const { file, seconds } of weighed) {
    let lightest = parts[0]
    for (const part of parts) if (part.seconds < lightest.seconds) lightest = part
    lightest.files.push(file)
    lightest.seconds += seconds
  }
  for (const part of parts) part.files.sort()
  return parts
}

/**
 * `--shard=2/3` read as a part of the browser journeys.
 * @param {string} shard
 * @returns {{ index: number, total: number }}
 */
export function parseShard(shard) {
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(shard)
  if (!match) throw new Error(`--shard=<partie>/<total> : ${shard}`)
  const index = Number(match[1])
  const total = Number(match[2])
  if (index > total) throw new Error(`--shard=${shard} : la partie dépasse le total`)
  return { index, total }
}

/**
 * The parts of the browser journeys of the site at `root`, each with its files and expected
 * seconds, numbered from 1.
 * @param {string} root
 * @param {number} total
 * @returns {{ index: number, total: number, files: string[], seconds: number }[]}
 */
export function browserParts(root, total) {
  return splitByDuration(journeyFiles(root), readDurations(root), total).map((part, at) => ({
    index: at + 1,
    total,
    ...part,
  }))
}

/**
 * The Playwright arguments that select a part's files: their paths from the site's folder, where
 * tests/run.mjs starts Playwright (a file filter of Playwright matches the path, so the folder
 * keeps `site.spec.ts` from also selecting `other-site.spec.ts`).
 * @param {{ files: string[] }} part
 */
export const partArgs = (part) => part.files.map((file) => `${JOURNEYS_DIR}/${file}`)

/** How many of a file's latest whole runs its written duration is the median of. */
export const MEASURED_RUNS = 5

/**
 * The durations to write from the results: for each file, the median of the sums of its tests'
 * durations over its MEASURED_RUNS latest runs that have them, in whole seconds (repasse des
 * outils, morceau 1, 14 December 2026: the latest run alone gave page-exposition 76 s for 11, one
 * loaded run). Files without results, and the journeys a site runs as a stage of their own
 * (`asStages`: the stage's time, seed and server included, is written by hand), keep their
 * measure; files that no longer exist leave. Sorted, for a readable diff.
 * @param {{ file: string, duration?: number, run?: string, at: string }[]} entries history lines
 * @param {string[]} files the journey files now
 * @param {Record<string, number>} previous
 * @param {string[]} [asStages] journey files the site runs as a stage (tests/site-suite.mjs)
 * @returns {Record<string, number>}
 */
export function measuredDurations(entries, files, previous, asStages = []) {
  /** @type {Map<string, Map<string, { at: string, ms: number }>>} */
  const runs = new Map()
  const prefix = `${JOURNEYS_DIR}/`
  for (const entry of entries) {
    if (typeof entry.duration !== 'number' || !entry.run || !entry.file.startsWith(prefix)) continue
    const file = entry.file.slice(prefix.length)
    const own = runs.get(file) ?? new Map()
    runs.set(file, own)
    const run = own.get(entry.run)
    if (run) {
      run.ms += entry.duration
      if (entry.at > run.at) run.at = entry.at
    } else own.set(entry.run, { at: entry.at, ms: entry.duration })
  }
  /** @type {Record<string, number>} */
  const next = {}
  for (const file of files) {
    const latest = [...(runs.get(file)?.values() ?? [])]
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
      .slice(0, MEASURED_RUNS)
      .map((run) => run.ms)
    const seconds =
      latest.length && !asStages.includes(file)
        ? Math.max(1, Math.round(median(latest) / 1000))
        : previous[file]
    if (seconds !== undefined) next[file] = seconds
  }
  return Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b)))
}

/** @param {Record<string, number>} durations */
export function partsReport(durations, files = Object.keys(durations), total = BROWSER_SHARDS) {
  return splitByDuration(files, durations, total)
    .map(
      (part, at) =>
        `  part ${at + 1}/${total} : ${Math.round(part.seconds)} s, ${part.files.length} fichiers`,
    )
    .join('\n')
}

/**
 * `pnpm test --durees [--ecrire]` (was scripts/test-durees.mjs): the measured duration of each
 * browser journey file and the parts they give; `--ecrire` writes them to DURATIONS_FILE. Each
 * journey's time is the median of the latest whole parts that ran it here (the detector's history,
 * measuredDurations): a run of some journeys only, repeated or slowed (`pnpm test --comme-ci`)
 * leaves no duration. A file with no measure, or one the site runs as a stage of its own
 * (`asStages`, browser.stageJourneys of tests/site-suite.mjs), keeps the one written by hand. To
 * run after adding or changing heavy journeys, then commit with them.
 * @param {string[]} argv @param {string} [root] @param {string[]} [asStages]
 */
export function showDurations(argv, root = process.cwd(), asStages = []) {
  const files = journeyFiles(root)
  const previous = readDurations(root)
  const next = measuredDurations(readHistory(historyFile()), files, previous, asStages)
  for (const file of files)
    console.log(
      `${file.padEnd(48)} ${String(next[file] ?? '—').padStart(5)} s` +
        (previous[file] !== undefined && previous[file] !== next[file]
          ? `  (avant : ${previous[file]} s)`
          : ''),
    )
  console.log(`\nParts du navigateur :\n${partsReport(next, files)}`)
  if (!argv.includes('--ecrire'))
    return console.log(`\npnpm test --durees --ecrire pour écrire ${DURATIONS_FILE}.`)
  writeFileSync(join(root, DURATIONS_FILE), `${JSON.stringify(next, null, 2)}\n`)
  console.log(`\n${DURATIONS_FILE} écrit.`)
}
