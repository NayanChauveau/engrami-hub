/**
 * The followed list of flaky tests. In CI, a browser test that fails then passes on its retry is
 * shown in the job summary and as a « Test instable » annotation (tests/support/ci-reporter.mjs).
 * `pnpm test --instables` reads those annotations on the CI runs of the last days (gh CLI) and
 * adds the new sightings to tests/INSTABLES.md, one line each, state « à corriger ». The cause
 * and the fix go in that line; the list is back to zero before each release.
 *
 * The detector (règle du porteur, 6 décembre 2026 : « très bonne idée »): each local `pnpm test`
 * writes the result of each test to a history (historique-tests.jsonl, beside the test lock), with
 * the code it ran on and the run: the browser journeys, and since 7 December 2026 the node:test
 * tests (coverage-floor.mjs passes nodeHistoryArgs) and any runner a site adds (an app's Jest
 * reporter), all asked through TEST_HISTORY_* (historyEnv). A test that failed then passed on the same code is flaky, seen
 * here without waiting for CI: `pnpm test` says so at its end, `pnpm test --instables` adds it to
 * the list, and its journey passes 5 times before a batch instead of 2 (scripts/moteur.mjs).
 *
 *   pnpm test --instables [--jours=14] [--sans-ci]
 *
 * It is also the node:test reporter of that history (its default export, was
 * tests/support/history-reporter.mjs): each test's result, with its suites, its file and its
 * line, added once the run ends; passed by nodeHistoryArgs when `pnpm test` asks for the history.
 *
 * Standard library and the gh CLI only.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { devNull, homedir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { fileURLToPath } from 'node:url'

const TITLE = 'Test instable'
const FILE = 'tests/INSTABLES.md'
const HEADER = '| Vu le | Où | Test | Passage | État |'

const cell = (text) =>
  String(text)
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\|/g, '\\|')

/**
 * @param {{ url: string, createdAt: string, branch: string }} run
 * @param {{ path: string, start_line: number, title: string, message: string }[]} list
 */
export const fromAnnotations = (run, list) =>
  list
    .filter((annotation) => annotation.title === TITLE)
    .map((annotation) => ({
      day: run.createdAt.slice(0, 10),
      where: `${annotation.path}:${annotation.start_line}`,
      what: annotation.message,
      run: run.url,
      branch: run.branch,
    }))

/**
 * The list with the sightings it does not have yet (same run, same place), after its table.
 * @param {string} markdown
 * @param {({ day: string, where: string, what: string, run: string, branch: string } | { day: string, where: string, what: string, local: string })[]} sightings
 *   `local`: a sighting of the detector (localSightings), with its code instead of a CI run.
 * @returns {string}
 */
export function addSightings(markdown, sightings) {
  const lines = markdown.split('\n')
  const header = lines.indexOf(HEADER)
  if (header === -1) throw new Error(`${FILE} : tableau « ${HEADER} » introuvable`)
  let end = header + 2
  while (end < lines.length && lines[end]?.startsWith('|')) end++
  const known = lines.slice(header + 2, end).join('\n')
  const passage = (sighting) =>
    sighting.local
      ? `local (code ${sighting.local})`
      : `[${sighting.run.split('/').at(-1)}](${sighting.run}) (${cell(sighting.branch)})`
  const added = sightings
    .filter(
      (sighting) =>
        !(
          known.includes(sighting.local ? `(code ${sighting.local})` : `(${sighting.run})`) &&
          known.includes(sighting.where)
        ),
    )
    .map(
      (sighting) =>
        `| ${sighting.day} | ${sighting.where} | ${cell(sighting.what)} | ${passage(sighting)} | à corriger |`,
    )
  const unique = [...new Set(added)]
  if (!unique.length) return markdown
  return [...lines.slice(0, end), ...unique, ...lines.slice(end)].join('\n')
}

// ---------------------------------------------------------------- the detector

/**
 * The machine's results, beside the test lock (TEST_SUITE_LOCK_DIR): each test's, each journey's
 * rodage and each tested commit (readEntries).
 * @param {string} [dir]
 */
export const historyFile = (
  dir = process.env.TEST_SUITE_LOCK_DIR || join(homedir(), '.cache', 'test-suites'),
) => join(dir, 'historique-tests.jsonl')

/**
 * The code a run tests: the tracked files as committed, the uncommitted changes and the new files.
 * The same fingerprint twice means nothing changed in between, in any file a test may cover.
 * @param {string} cwd
 */
export function codeFingerprint(cwd) {
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 })
  const hash = createHash('sha256')
  hash.update(git('ls-files', '-s'))
  hash.update(git('diff', 'HEAD', '--binary'))
  const others = git('ls-files', '--others', '--exclude-standard', '-z')
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .sort()
  for (const file of others) {
    hash.update(file)
    try {
      hash.update(readFileSync(join(cwd, file)))
    } catch {
      // Gone in between.
    }
  }
  return hash.digest('hex')
}

/**
 * @typedef {{ title: string, file: string, line: number, outcome: string, code: string,
 *   at: string, run?: string, duration?: number }} HistoryEntry
 */

/**
 * Adds a run's results to the history, one JSON line each.
 * @param {string} history
 * @param {{ title: string, file: string, line: number, outcome: string, duration?: number }[]} results
 * @param {{ code: string, at?: Date, run?: string }} run `run`: the `pnpm test` they came from
 */
export function appendHistory(history, results, { code, at = new Date(), run }) {
  if (!results.length) return
  mkdirSync(dirname(history), { recursive: true })
  appendFileSync(
    history,
    results
      .map(({ title, file, line, outcome, duration }) =>
        JSON.stringify({
          at: at.toISOString(),
          file,
          line,
          title,
          outcome,
          code,
          run,
          // A browser journey's milliseconds, from a whole part only (tests/run.mjs): what
          // `pnpm test --durees` reads to balance the parts (tests/support/browser-parts.mjs).
          ...(typeof duration === 'number' ? { duration } : {}),
        }),
      )
      .map((line) => `${line}\n`)
      .join(''),
  )
  keepSmall(history)
}

/**
 * The one place of the machine's results (tâche T, décision du porteur du 9 décembre 2026 : «
 * l'endroit unique des résultats »). Beside each test's result (no `kind`), the same file holds:
 * - `kind: 'rodage'`: a journey played as it is now (`key`: its content's fingerprint) under a
 *   `mode` (`comme-ci` for a site journey, `ios` or `android` for the app's), passed or not, and how
 *   many times in that run (`runs`): scripts/moteur.mjs counts the passes in a row;
 * - `kind: 'suite'`: a commit the full suite (or a targeted run, `base` and `groups`) passed on, in a
 *   repository (`depot`): scripts/moteur.mjs, for `pnpm release --pousser`.
 * They replace rodage.json and tested-<dépôt>.json, imported once (importLegacy).
 * @typedef {{ kind: 'rodage', at: string, mode: string, file: string, key: string,
 *   outcome: string, runs: number }} RodageEntry
 * @typedef {{ kind: 'suite', at: string, depot: string, commit: string, base?: string,
 *   groups?: string[] }} SuiteEntry
 */

/**
 * Every line of the history, whatever its kind, oldest first. The stores it replaces, still beside
 * it, are imported first (importLegacy).
 * @param {string} history
 * @returns {Record<string, any>[]}
 */
export function readEntries(history) {
  importLegacy(history)
  if (!existsSync(history)) return []
  keepSmall(history)
  /** @type {Record<string, any>[]} */
  const entries = []
  for (const line of linesOf(history, statSync(history).size)) {
    const entry = parsed(line)
    if (entry) entries.push(entry)
  }
  return entries
}

/** One line of the history as an object; null for a damaged or empty one. @param {string} line */
const parsed = (line) => {
  try {
    const entry = line.trim() ? JSON.parse(line) : null
    return entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : null
  } catch {
    return null
  }
}

/**
 * Each line of a file up to `end`, read by blocks of 4 Mo: never the whole file in one string
 * (20 December 2026: 537 Mo of history, beyond the 512 Mo a string of Node holds, broke every
 * pre-batch of the machine).
 * @param {string} file @param {number} end
 * @returns {Generator<string>}
 */
function* linesOf(file, end) {
  const fd = openSync(file, 'r')
  const decoder = new StringDecoder('utf8')
  const buffer = Buffer.alloc(4 * 1024 * 1024)
  let rest = ''
  try {
    for (let position = 0; position < end;) {
      const read = readSync(fd, buffer, 0, Math.min(buffer.length, end - position), position)
      if (read === 0) break
      position += read
      const lines = (rest + decoder.write(buffer.subarray(0, read))).split('\n')
      rest = lines.pop() ?? ''
      yield* lines
    }
    rest += decoder.end()
    if (rest) yield rest
  } finally {
    closeSync(fd)
  }
}

/** Beyond this size, the history is kept to what proves something (compactHistory). */
export const HISTORY_LIMIT = 64 * 1024 * 1024
/** A test's passes alone prove nothing after a day: a run again on the same code comes sooner. */
const PASSES_KEPT_MS = 24 * 60 * 60 * 1000
/** No test's result after 30 days: the detector reads a week, `--instables` two at most. */
const RESULTS_KEPT_MS = 30 * 24 * 60 * 60 * 1000

/** The history kept to what proves something once it grows past HISTORY_LIMIT. @param {string} history */
function keepSmall(history) {
  if (existsSync(history) && statSync(history).size > HISTORY_LIMIT) compactHistory(history)
}

/**
 * The history rewritten to what proves something (99 % of its lines, on 20 December 2026, were
 * passes of tests that never failed on their code): every line of another kind (rodage, suite,
 * stage, screens), and the tests' results of the last 30 days that are a failure, the passes of a
 * test that failed on the same code (the detector's proof), a journey's duration, or a pass of the
 * last day. Read and written by blocks; the lines another run adds meanwhile are kept as they are;
 * one compaction at a time (`<history>.compactage`, left over after 10 minutes).
 * @param {string} history @param {Date} [now]
 */
export function compactHistory(history, now = new Date()) {
  if (!existsSync(history)) return
  const lock = `${history}.compactage`
  try {
    closeSync(openSync(lock, 'wx'))
  } catch {
    try {
      if (Date.now() - statSync(lock).mtimeMs < 10 * 60 * 1000) return
      rmSync(lock, { force: true })
      closeSync(openSync(lock, 'wx'))
    } catch {
      return
    }
  }
  const temporary = `${history}.${String(process.pid)}.tmp`
  try {
    const end = statSync(history).size
    /** @param {Record<string, any>} entry */
    const key = (entry) => `${entry.file}\u0000${entry.title}\u0000${entry.code}`
    /** @param {Record<string, any>} entry */
    const age = (entry) => now.getTime() - new Date(String(entry.at)).getTime()
    const failed = new Set()
    for (const line of linesOf(history, end)) {
      const entry = parsed(line)
      if (entry && !entry.kind && ['unexpected', 'flaky'].includes(entry.outcome))
        failed.add(key(entry))
    }
    /** @param {Record<string, any>} entry */
    const kept = (entry) =>
      entry.kind !== undefined ||
      (!(age(entry) > RESULTS_KEPT_MS) &&
        (typeof entry.duration === 'number' ||
          failed.has(key(entry)) ||
          !(age(entry) > PASSES_KEPT_MS)))
    const fd = openSync(temporary, 'w')
    try {
      let block = ''
      for (const line of linesOf(history, end)) {
        const entry = parsed(line)
        if (!entry || !kept(entry)) continue
        block += `${line}\n`
        if (block.length > 1024 * 1024) {
          writeSync(fd, block)
          block = ''
        }
      }
      writeSync(fd, block)
      // What another run added meanwhile, byte for byte.
      const source = openSync(history, 'r')
      try {
        const buffer = Buffer.alloc(1024 * 1024)
        for (let position = end; ;) {
          const read = readSync(source, buffer, 0, buffer.length, position)
          if (read === 0) break
          writeSync(fd, buffer, 0, read)
          position += read
        }
      } finally {
        closeSync(source)
      }
    } finally {
      closeSync(fd)
    }
    renameSync(temporary, history)
  } finally {
    rmSync(temporary, { force: true })
    rmSync(lock, { force: true })
  }
}

/** The tests' results only (the detector, the durations). @param {string} history @returns {HistoryEntry[]} */
export function readHistory(history) {
  return /** @type {HistoryEntry[]} */ (
    readEntries(history).filter((entry) => !entry.kind && typeof entry.file === 'string')
  )
}

/**
 * Adds lines of another kind than a test's (rodage, suite), with the time they happened.
 * @param {string} history @param {Record<string, unknown>[]} entries @param {Date} [at]
 */
export function appendEntries(history, entries, at = new Date()) {
  if (!entries.length) return
  mkdirSync(dirname(history), { recursive: true })
  appendFileSync(
    history,
    entries.map((entry) => `${JSON.stringify({ at: at.toISOString(), ...entry })}\n`).join(''),
  )
  keepSmall(history)
}

/**
 * The stores this history replaces (rodage.json, tested-<dépôt>.json, beside it until 9 December
 * 2026), added to it once and renamed `<nom>.importe`: no rodage nor tested commit is lost by the
 * change. To remove once no machine has them (after the release of 16 December 2026).
 * @param {string} history
 */
export function importLegacy(history) {
  const dir = dirname(history)
  if (!existsSync(dir)) return
  for (const name of readdirSync(dir)) {
    const tested = name.match(/^tested-([0-9a-f]{16})\.json$/)
    if (name !== 'rodage.json' && !tested) continue
    const file = join(dir, name)
    let value
    try {
      value = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      value = null
    }
    /** @type {Record<string, unknown>[]} */
    const lines = []
    if (tested && Array.isArray(value))
      for (const entry of [...value].reverse())
        if (typeof entry?.commit === 'string')
          lines.push({
            at: entry.at ?? new Date(0).toISOString(),
            kind: 'suite',
            depot: tested[1],
            ...entry,
          })
    if (!tested && value && typeof value === 'object')
      for (const [key, entry] of Object.entries(value)) {
        const app = key.match(/^app:(ios|android):([0-9a-f]+)$/)
        if (typeof entry?.file !== 'string') continue
        lines.push({
          at: entry.at ?? new Date(0).toISOString(),
          kind: 'rodage',
          mode: app ? app[1] : 'comme-ci',
          file: entry.file,
          key: app ? app[2] : key,
          outcome: (entry.runs ?? 0) > 0 ? 'expected' : 'unexpected',
          runs: entry.runs ?? 0,
        })
      }
    if (lines.length) {
      mkdirSync(dir, { recursive: true })
      appendFileSync(history, lines.map((line) => `${JSON.stringify(line)}\n`).join(''))
    }
    renameSync(file, `${file}.importe`)
  }
}

/**
 * The flaky tests of a history: failed then passed on the same code (or « flaky », failed then
 * passed on a retry). Failed on one code and passed on another is a break or a fix, not flaky.
 * One entry per test, its first failure; sorted by file and line.
 * @param {HistoryEntry[]} entries
 * @returns {HistoryEntry[]}
 */
export function detectFlaky(entries) {
  const seen = new Map()
  for (const entry of entries) {
    const key = `${entry.file}\u0000${entry.title}\u0000${entry.code}`
    const outcomes = seen.get(key) ?? { first: null, failed: false, passed: false, flaky: false }
    if (entry.outcome === 'unexpected') {
      outcomes.failed = true
      outcomes.first ??= entry
    } else if (entry.outcome === 'expected') outcomes.passed = true
    else if (entry.outcome === 'flaky') {
      outcomes.flaky = true
      outcomes.first ??= entry
    }
    seen.set(key, outcomes)
  }
  const flaky = new Map()
  for (const outcomes of seen.values())
    if (outcomes.flaky || (outcomes.failed && outcomes.passed)) {
      const key = `${outcomes.first.file}\u0000${outcomes.first.title}`
      if (!flaky.has(key)) flaky.set(key, outcomes.first)
    }
  return [...flaky.values()].sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.title.localeCompare(b.title),
  )
}

/**
 * The flaky tests among those a run ran (its `run` id), on that run's code: what `pnpm test`
 * says at its end.
 * @param {HistoryEntry[]} entries
 * @param {string} run
 */
export function flakyOfRun(entries, run) {
  // On the run's own code only: a test fixed since (flaky on an older code) is no longer said.
  const key = (entry) => `${entry.file}\u0000${entry.title}\u0000${entry.code}`
  const ran = new Set(entries.filter((entry) => entry.run === run).map(key))
  return detectFlaky(entries.filter((entry) => ran.has(key(entry))))
}

/**
 * What `pnpm test` gives every runner below it so they add to the history: the file, the code,
 * the run, and the folder that asked (tests/run.mjs; never in CI, which has its retry).
 * @param {{ file: string, code: string, run: string, root: string }} target
 */
export const historyEnv = ({ file, code, run, root }) => ({
  TEST_HISTORY_FILE: file,
  TEST_HISTORY_CODE: code,
  TEST_HISTORY_RUN: run,
  TEST_HISTORY_ROOT: root,
})

const real = (path) => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/**
 * Where a runner adds its results, or null: nothing asked, or asked by another folder than this
 * one or a folder inside it (an app, a package). A tool's own tests run a runner in a temporary
 * folder of their own: they never write the real history.
 * @param {Record<string, string | undefined>} [env]
 * @param {string} [cwd]
 * @returns {{ file: string, code: string, run: string, root: string } | null}
 */
export function historyTarget(env = process.env, cwd = process.cwd()) {
  const file = env.TEST_HISTORY_FILE
  const code = env.TEST_HISTORY_CODE
  const run = env.TEST_HISTORY_RUN
  const root = env.TEST_HISTORY_ROOT
  if (!file || !code || !run || !root) return null
  const here = real(cwd)
  if (here !== real(root) && !here.startsWith(`${real(root)}${sep}`)) return null
  return { file, code, run, root }
}

/**
 * The arguments that make `node --test` add its results to the history, beside its usual output
 * (spec on stdout: its coverage table is read); none when no history is asked here.
 * @param {Record<string, string | undefined>} [env]
 * @param {string} [cwd]
 */
export const nodeHistoryArgs = (env = process.env, cwd = process.cwd()) =>
  historyTarget(env, cwd)
    ? [
        '--test-reporter=spec',
        '--test-reporter-destination=stdout',
        `--test-reporter=${fileURLToPath(import.meta.url)}`,
        `--test-reporter-destination=${devNull}`,
      ]
    : []

/**
 * The journeys seen flaky: by the detector, and the lines of tests/INSTABLES.md still to fix
 * (their « Où » a tests/e2e/…spec.ts). They pass 5 times before a batch (scripts/moteur.mjs).
 * @param {{ history: HistoryEntry[], instables: string }} sources
 * @returns {Set<string>}
 */
export function flakyFiles({ history, instables }) {
  const files = new Set(detectFlaky(history).map((entry) => entry.file))
  for (const line of instables.split('\n')) {
    const cells = line.split(/(?<!\\)\|/).map((cell) => cell.trim())
    const where = cells[2] ?? ''
    const state = cells[5] ?? ''
    const file = where.match(/^(tests\/e2e\/[^\s:]+\.spec\.ts)/)?.[1]
    if (file && /^à corriger/.test(state)) files.add(file)
  }
  return files
}

/**
 * The detector's flaky tests as lines for tests/INSTABLES.md (addSightings): local, with the code.
 * @param {HistoryEntry[]} flaky
 */
export const localSightings = (flaky) =>
  flaky.map((entry) => ({
    day: entry.at.slice(0, 10),
    where: `${entry.file}:${String(entry.line)}`,
    what: `${entry.title} (échoué puis réussi sans changement de code)`,
    local: entry.code.slice(0, 7),
  }))

const gh = (...args) =>
  JSON.parse(execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))

function ciSightings(since) {
  const repository = gh('repo', 'view', '--json', 'nameWithOwner').nameWithOwner
  const runs = gh(
    'run',
    'list',
    '--workflow',
    'ci.yml',
    '--limit',
    '100',
    '--created',
    `>=${since}`,
    '--json',
    'databaseId,url,createdAt,headBranch',
  )
  const sightings = []
  for (const run of runs) {
    const jobs = gh('api', `repos/${repository}/actions/runs/${run.databaseId}/jobs`, '--paginate')
    for (const job of jobs.jobs ?? []) {
      if (!/browser|navigateur/i.test(job.name)) continue
      const list = gh('api', `repos/${repository}/check-runs/${job.id}/annotations`)
      sightings.push(
        ...fromAnnotations(
          { url: run.url, createdAt: run.createdAt, branch: run.headBranch },
          list,
        ),
      )
    }
  }
  return sightings
}

/**
 * `pnpm test --instables [--jours=14] [--sans-ci]`: the new sightings, the detector's and CI's,
 * added to tests/INSTABLES.md.
 * @param {string[]} argv
 */
export function noteFlaky(argv) {
  const days = Number(
    argv.find((arg) => arg.startsWith('--jours='))?.slice('--jours='.length) ?? 14,
  )
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)
  // The detector's first: they need neither GitHub nor the network.
  const sightings = localSightings(detectFlaky(readHistory(historyFile())))
  if (!argv.includes('--sans-ci'))
    try {
      sightings.push(...ciSightings(since))
    } catch (error) {
      console.error(
        `CI non lue (${error instanceof Error ? error.message.split('\n')[0] : String(error)}) : seulement le détecteur local.`,
      )
    }
  const before = readFileSync(FILE, 'utf8')
  const after = addSightings(before, sightings)
  if (after === before) return console.log(`Aucun nouveau test instable depuis le ${since}.`)
  writeFileSync(FILE, after)
  const count = after.split('\n').length - before.split('\n').length
  console.log(
    `${count} nouveau(x) test(s) instable(s) noté(s) dans ${FILE} : cause et correction à faire.`,
  )
}

/**
 * The node:test reporter: suites, skipped and todo tests are left out; only what ran and passed or
 * failed counts.
 * @param {AsyncIterable<{ type: string, data: any }>} source
 */
export default async function* historyReporter(source) {
  const target = historyTarget()
  /** @type {Map<string, string[]>} the names of the suites open in each file */
  const open = new Map()
  /** @type {{ title: string, file: string, line: number, outcome: string }[]} */
  const results = []
  for await (const { type, data } of source) {
    const file = data?.file ?? ''
    if (type === 'test:start') {
      const names = (open.get(file) ?? []).slice(0, data.nesting)
      names.push(data.name)
      open.set(file, names)
    }
    if (type !== 'test:pass' && type !== 'test:fail') continue
    if (data.details?.type === 'suite' || data.skip || data.todo) continue
    const suites = (open.get(file) ?? []).slice(0, data.nesting)
    results.push({
      title: [...suites, data.name].join(' › '),
      file: target ? relative(target.root, file).split('\\').join('/') : file,
      line: data.line ?? 0,
      outcome: type === 'test:pass' ? 'expected' : 'unexpected',
    })
  }
  if (target) appendHistory(target.file, results, target)
  yield ''
}
