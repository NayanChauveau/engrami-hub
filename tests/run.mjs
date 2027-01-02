// One entry point locally and in CI. Own every resource; never reuse a developer database.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, open, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { createServer } from 'node:net'
import { pathToFileURL } from 'node:url'
import { staticTools } from '../scripts/design-system/reglages.mjs'
import { workspaceChecks } from '../scripts/workspace-checks.mjs'
import { siteSuiteHooks } from './support/site-suite.mjs'
import { withoutCredentials } from './support/suite-env.mjs'
import {
  BUILD_STAGE_TIMEOUT_MS,
  STAGE_TIMEOUT_MS,
  UNIT_STAGE_TIMEOUT_MS,
  stagePatience,
} from './support/stage-limits.mjs'
import { allMode, errorExcerpt, failureSummary, suiteLogPath } from './support/suite-failures.mjs'
import { teeOutput } from './support/server-log.mjs'
import { NEAR_LIMIT, currentTest, nearLimitWarning, stagesSummary } from './support/ci-summary.mjs'
import { AUDIT_EXTENSION_SQL, auditPostgresArgs } from '../scripts/audit/suite.mjs'
import { acquireTestLock } from '../scripts/test-lock.mjs'
import { routineHygiene } from '../scripts/disk-hygiene.mjs'
import {
  apartFromSite,
  diffIn,
  readTested,
  recordGroups,
  recordTested,
  alreadyTested,
  runCounts,
  suiteRequired,
  targetFor,
  testedRecord,
  workingState,
} from '../scripts/moteur.mjs'
import {
  browserParts,
  journeyFiles,
  parseShard,
  partArgs,
  showDurations,
} from './support/browser-parts.mjs'
import { commeCi, databaseEndpoint, databaseNetwork } from './support/comme-ci.mjs'
import {
  appendHistory,
  codeFingerprint,
  flakyOfRun,
  historyEnv,
  historyFile,
  nodeHistoryArgs,
  noteFlaky,
  readHistory,
} from '../scripts/instables.mjs'

// One entry point (153, 11 December 2026): what were commands of their own are modes of
// `pnpm test`, handled here before any suite starts.
//   pnpm test tests/a.test.ts tests/b.test.tsx   these node tests only, through the machine's lock
//   pnpm test --comme-ci --group=<groupe> [--fois=N] [--grep=…] [fichiers]   as on GitHub's runners
//   pnpm test --relever-couverture               the static group, each coverage floor raised
//   pnpm test --code-mort [--ecrire]             dead code (knip) alone; --ecrire lowers its ratchet
//   pnpm test --durees [--ecrire]                the browser journeys' durations and parts
//   pnpm test --instables [--jours=14] [--sans-ci]   new flaky tests noted in tests/INSTABLES.md
//   pnpm test --au-bout                          every stage goes on after a red one (TEST_ALL=1)
{
  const given = process.argv.slice(2)
  const own = given.includes('--') ? given.slice(0, given.indexOf('--')) : given
  if (own.includes('--parallele')) {
    console.error(
      '--parallele est retiré (repasse des outils, 14 décembre 2026) : la suite tourne une étape après l’autre, ici comme en CI.',
    )
    process.exit(2)
  }
  if (own.includes('--tout')) {
    console.error(
      '--tout s’appelle --au-bout : la suite va au bout et donne tous ses échecs. Pour tout rejouer sans rien sauter : --complet.',
    )
    process.exit(2)
  }
  if (own.includes('--comme-ci'))
    process.exit(
      await commeCi(own).catch((error) => {
        console.error(error instanceof Error ? error.message : String(error))
        return 2
      }),
    )
  if (own.includes('--durees')) {
    // The journeys the site runs as a stage of their own keep their weight written by hand.
    const site = siteSuiteHooks(
      existsSync('tests/site-suite.mjs')
        ? await import(pathToFileURL(resolve('tests/site-suite.mjs')).href)
        : {},
    )
    showDurations(own, process.cwd(), site.browser.stageJourneys)
    process.exit(0)
  }
  if (own.includes('--instables')) {
    noteFlaky(own)
    process.exit(0)
  }
  // Dead code alone (was `pnpm code-mort`, a command of its own until 14 December 2026, repasse
  // des outils, morceau 1): the static group runs the same check; this mode lowers its ratchet.
  if (own.includes('--code-mort')) {
    const release = await acquireTestLock({ name: 'pnpm test --code-mort' })
    const done = spawnSync(
      process.execPath,
      ['scripts/dead-code.mjs', ...(own.includes('--ecrire') ? ['--ecrire'] : [])],
      { stdio: 'inherit' },
    )
    release()
    process.exit(done.status ?? 1)
  }
  if (own.includes('--relever-couverture')) {
    process.env['COVERAGE_FLOOR_RAISE'] = '1'
    if (!own.some((arg) => arg.startsWith('--group='))) process.argv.push('--group=static')
  }
  const files = own.filter((arg) => /\.test\.[cm]?[jt]sx?$/.test(arg))
  if (files.length) {
    const command = ['--import', 'tsx', ...nodeHistoryArgs(), '--test', ...files]
    const release = await acquireTestLock({ name: `node --test ${files.join(' ')}`.slice(0, 120) })
    const code = await new Promise((done) => {
      const child = spawn(process.execPath, command, { stdio: 'inherit' })
      for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
      child.on('exit', (status) => done(status ?? 1))
    })
    release()
    process.exit(code)
  }
}

// Container, label and temporary names come from the site configuration, so two sites made
// from the same starter can run their suites side by side.
const { slug } = JSON.parse(await readFile('site.config.json', 'utf8'))
// The tests of the site's own modules (tests/site-suite.mjs, per site): see tests/support/site-suite.mjs.
const siteSuite = siteSuiteHooks(
  existsSync('tests/site-suite.mjs')
    ? await import(pathToFileURL(resolve('tests/site-suite.mjs')).href)
    : {},
)

// The commit and the tree as the run starts: a full green run on a clean tree is noted for
// `pnpm release --pousser` (scripts/moteur.mjs), when the site asks for it
// (release.exigerSuite in audits.site.json). Never in CI.
const startState = !process.env.CI && suiteRequired() ? workingState('.') : null
// After `--`, Playwright's own arguments for the browser group (files, --grep, --repeat-each):
// `pnpm test --comme-ci` (tests/support/comme-ci.mjs) passes them.
const separator = process.argv.indexOf('--')
const ownArgs = separator === -1 ? process.argv : process.argv.slice(0, separator)
const playwrightArgs = separator === -1 ? [] : process.argv.slice(separator + 1)
const requested = ownArgs.find((arg) => arg.startsWith('--group='))?.slice('--group='.length)
// `pnpm test` alone, on a clean tree of a site that records its runs: only the groups the files
// changed since each group's nearest green commit touch, at most TARGET_MAX_FILES of them, chosen
// as in CI (scripts/moteur.mjs: a green group is never run again on the same code, tâche T);
// `--complet` runs everything.
const targeted =
  startState?.clean &&
  !requested &&
  !playwrightArgs.length &&
  !ownArgs.some((arg) => arg.startsWith('--shard=')) &&
  !ownArgs.includes('--complet')
    ? targetFor({
        head: startState.head,
        tested: readTested(testedRecord('.')),
        diff: diffIn('.'),
        apart: apartFromSite('.'),
      })
    : null
const target = targeted?.target ?? null
if (targeted)
  console.log(
    target
      ? `Suite ciblée (${targeted.reason}) : ${target.groups.length ? `groupes ${target.groups.join(', ')}` : 'arbre identique, rien à rejouer'}. pnpm test --complet pour tout.`
      : `Suite complète : ${targeted.reason}.`,
  )
// `pnpm test` runs every group; CI runs them as parallel jobs with `pnpm test --group=<name>`.
const allGroups = ['static', 'database', 'web', 'browser', 'performance']
const groups = new Set(requested ? requested.split(',') : (target?.groups ?? allGroups))
for (const group of groups)
  if (!allGroups.includes(group)) throw new Error(`Groupe de tests inconnu : ${group}`)
// A full run asked again on code already fully tested here (tâche T, étape 5): the machine's lock
// may make it wait for the night (« une mesure longue en boucle passe la nuit »).
const again =
  Boolean(startState?.clean) &&
  ownArgs.includes('--complet') &&
  alreadyTested({
    head: startState?.head ?? '',
    tested: readTested(testedRecord('.')),
    diff: diffIn('.'),
    apart: apartFromSite('.'),
  })
// One suite at a time on the machine (scripts/test-lock.mjs): waits here while another one runs.
// Its children (the node tests, an app's check) inherit the lock through TEST_SUITE_LOCK_HOLDER.
// A targeted run is named by its groups: a machine's gate may give a static run a small place.
await acquireTestLock({
  // The groups it runs (the lock may weigh it by them, tâche T), and whether it is a full run again
  // on code already fully tested.
  groups: [...groups],
  again,
  name: target
    ? target.groups.length
      ? `pnpm test --group=${target.groups.join(',')} (suite ciblée depuis ${target.base.slice(0, 7)})`
      : `suite ciblée de pnpm test : rien à rejouer depuis ${target.base.slice(0, 7)}`
    : ['pnpm test', ...process.argv.slice(2)].join(' '),
})
// Outside CI: an alert when the disk runs short, and the weekly Docker cleanup (a full disk broke
// Docker on 3 December 2026). See scripts/disk-hygiene.mjs and `pnpm menage`.
routineHygiene()

const suiteStart = Date.now()
const id = randomBytes(6).toString('hex')
const container = `${slug}-tests-${id}`
const build = `.test-build/${id}`
const directory = await mkdtemp(join(tmpdir(), `${slug}-tests-`))
// The last run's log, kept after it in the folder (tests/support/suite-failures.mjs, nœud
// journal-suite-garde): never removed with the temporary folder, the next run starts it again.
const logPath = suiteLogPath(resolve('.'))
mkdirSync(join(logPath, '..'), { recursive: true })
const log = await open(logPath, 'w', 0o600)
/** Where the log ends now: a stage's part of it starts there. */
const logSize = () => {
  try {
    return statSync(logPath).size
  } catch {
    return 0
  }
}
const children = new Set()
// The browser test running now (tests/support/ci-reporter.mjs): named by a stage near its limit.
const currentTestFile = join(directory, 'playwright-current.json')
/** Each stage of this run, for the job summary in CI (tests/support/ci-summary.mjs). */
const stageResults = []
let containerStarted = false
// The release audit (pnpm audit:perf, scripts/audit/): the folder where this run leaves its measures.
const audit = process.env['AUDIT_MESURES'] ? resolve(process.env['AUDIT_MESURES']) : null
let interrupted = false
// Do not inherit real provider credentials, of the shell or of the folder's env files (every
// *_WEBHOOK_SECRET included). Explicit empty values prevent dotenv from loading them.
const base = withoutCredentials(process.env, '.')
Object.assign(base, {
  STRIPE_MODE: 'test',
  STRIPE_TEST_SECRET_KEY: '',
  STRIPE_TEST_WEBHOOK_SECRET: '',
  STRIPE_LIVE_SECRET_KEY: '',
  STRIPE_LIVE_WEBHOOK_SECRET: '',
  GOOGLE_MAPS_API_KEY: '',
  SMTP_URL: '',
  EMAIL_FROM: '',
  BOOTSTRAP_ADMIN_EMAIL: '',
  BOOTSTRAP_ADMIN_NAME: '',
  BOOTSTRAP_ADMIN_PASSWORD: '',
  NODE_ENV: 'test',
  // The local development bypass of `pnpm dev:setup` (written in .env) never reaches the suite,
  // except the one stage that checks a visitor on /admin under it (set there explicitly).
  PAYLOAD_TOTP_LOCAL_DEV_BYPASS: '',
  PAYLOAD_SECRET: randomBytes(32).toString('hex'),
  BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
  JOBS_AUTORUN: 'false',
  COMMERCE_PAYMENT_MODE: 'simulated',
  EMAIL_MODE: 'simulated',
  NEXT_TELEMETRY_DISABLED: '1',
  // next dev's filesystem cache, never read again by a run that builds in a folder of its own
  // (next.config.mjs): off, it no longer writes and compacts in the middle of the journeys.
  NEXT_DEV_FILE_CACHE: 'off',
  // Its stages share one PostgreSQL side by side: a connection may wait more than the site's 5 s
  // (src/core/payload/config.ts, connectTimeout).
  DATABASE_CONNECT_TIMEOUT_MS: '30000',
  // The clock of the CI runners and of the production containers, whatever the machine's: a date
  // computed in local time passes on a Mac in Paris and fails in CI.
  TZ: 'UTC',
  NEXT_DIST_DIR: build,
  NEXT_TSCONFIG_PATH: `.test-tsconfig-${id}.json`,
  MEDIA_DIR: join(directory, 'media'),
  APP_URL: 'http://127.0.0.1:3201',
  DATABASE_URL: 'postgresql://build:build@127.0.0.1:1/build_test',
})
// The flaky-test detector (scripts/instables.mjs, règle du porteur du 6 décembre 2026): every
// runner below adds its results to the history, with the code and this run (the browser journeys
// here, node:test through coverage-floor.mjs, a site's own runners through TEST_HISTORY_*).
// Never in CI: it has its retry and its annotations.
const history = process.env.CI
  ? null
  : { file: historyFile(), code: codeFingerprint('.'), run: id, root: resolve('.') }
if (history) Object.assign(base, historyEnv(history))
/** The tests of this run seen flaky (failed then passed on the same code), said at its end. */
function reportFlaky() {
  if (!history) return
  for (const entry of flakyOfRun(readHistory(history.file), history.run))
    console.log(
      `Test instable détecté (échoué puis réussi sans changement de code) : ${entry.file}:${String(entry.line)} ${entry.title}. pnpm test --instables le note dans tests/INSTABLES.md${entry.file.startsWith('tests/e2e/') ? ' ; son parcours passe 5 fois au rodage' : ''}.`,
    )
}
const stop = async (child) => {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise((done) => child.once('exit', done))
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    return
  }
  const timer = setTimeout(() => {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {}
  }, 5000)
  await exited
  clearTimeout(timer)
}
/** `ownLog`: the process's output goes to that file too (tests/support/server-log.mjs). */
function launch(command, args, env = base, ownLog = undefined) {
  const child = spawn(command, args, {
    env,
    detached: true,
    stdio: ownLog ? ['ignore', 'pipe', 'pipe'] : ['ignore', log.fd, log.fd],
  })
  if (ownLog) teeOutput(child, log.fd, ownLog)
  children.add(child)
  child.once('exit', () => children.delete(child))
  return child
}
// `pnpm test --comme-ci` slows every process down on purpose and repeats the journeys: its hang
// guards wait that much longer (TEST_PATIENCE, a factor; 1 without it).
// One stage after the other, here as in CI (one group per job) and under `pnpm test --comme-ci`.
// The side by side mode (`--parallele`) left on 14 December 2026 (repasse des outils, morceau 1):
// on a Mac shared with other sessions' work, eight full runs of it on 9 December 2026 stopped on
// stages slowed past their guards, three browser parts did worse than one, and nobody used it since.
const patience = stagePatience(process.env)
async function run(command, args, env = base, timeout = STAGE_TIMEOUT_MS) {
  if (interrupted) throw new Error('Suite interrompue')
  const child = launch(command, args, env)
  const timer = setTimeout(() => void stop(child), timeout * patience)
  // At 80 % of the limit: which command, and which browser test, before the limit stops it.
  const near = setTimeout(
    () => {
      const warning = nearLimitWarning({
        command: [command, ...args].join(' ').slice(0, 200),
        limitMs: timeout * patience,
        test: currentTest(env.E2E_CURRENT_FILE ?? currentTestFile),
      })
      console.log(warning)
      if (process.env.GITHUB_STEP_SUMMARY)
        appendFileSync(
          process.env.GITHUB_STEP_SUMMARY,
          `> ${warning.split('::').at(-1).replace(/%25/g, '%')}\n\n`,
        )
    },
    timeout * patience * NEAR_LIMIT,
  )
  try {
    await new Promise((done, reject) => {
      child.once('error', reject)
      child.once('exit', (code, signal) =>
        code === 0 ? done() : reject(new Error(`${command} ${args.join(' ')} : ${signal || code}`)),
      )
    })
  } finally {
    clearTimeout(timer)
    clearTimeout(near)
  }
}
async function capture(command, args, env = base) {
  return new Promise((done, reject) => {
    const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', (data) => {
      output += data
    })
    child.on('error', reject)
    child.on('close', (code) =>
      code === 0 ? done(output.trim()) : reject(new Error(`${command} failed (${code})`)),
    )
  })
}
// `--shard=2/3`: a part of the browser journeys, one CI job each (ci.yml), split by their measured
// durations (tests/support/browser-parts.mjs), not by Playwright's count of tests.
const shard = ownArgs.find((arg) => arg.startsWith('--shard='))?.slice('--shard='.length)
/** The journey files that Playwright's arguments after `--` name, all of them without any. */
const namedJourneys = () => {
  const named = playwrightArgs.filter((arg) => !arg.startsWith('-') && arg.includes('.spec.'))
  const files = journeyFiles('.')
  return named.length
    ? files.filter((file) =>
        named.some((arg) => `tests/e2e/${file}`.endsWith(arg.replace(/^\.\//, ''))),
      )
    : files
}
/** The browser parts of this run: what each one runs (`files`) and its expected seconds. */
const runParts = shard
  ? (() => {
      const { index, total } = parseShard(shard)
      return [browserParts('.', total)[index - 1]]
    })()
  : playwrightArgs.length
    ? [{ index: 1, total: 1, files: namedJourneys(), seconds: 0 }]
    : browserParts('.', 1)
// `--au-bout` (or TEST_ALL=1), for a merge train: a red stage is noted and the run goes on; every
// failure comes at the end (tests/support/suite-failures.mjs). By default, the first one stops it.
const all = allMode(process.argv, process.env)
/** @type {{ groups: string[], name: string, message: string }[]} */
const failures = []
// `--group=static --shard=1/2` or `2/2` (ci.yml, STATIC_SHARDS of scripts/moteur.mjs): part 2 is the
// node tests with their coverage, part 1 every other static stage; without it, the whole group.
const staticPart = requested === 'static' && shard ? parseShard(shard).index : null
/** Whether this run plays the static stages of part `part` (1 or 2). @param {number} part */
const staticShare = (part) => staticPart === null || staticPart === part
// A stage that needs a module's files (`requires`) is skipped once scripts/remove-module.mjs removed it.
async function stage(group, name, action, requires = []) {
  if (![group].flat().some((wanted) => groups.has(wanted))) return
  const missing = requires.filter((file) => !existsSync(file))
  if (missing.length)
    return console.log(`- ${name} : sans objet (module retiré, ${missing[0]} absent)`)
  const start = Date.now()
  const from = logSize()
  console.log(`→ ${name}`)
  const seconds = () => (Date.now() - start) / 1000
  try {
    await action()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    stageResults.push({ name, ok: false, seconds: seconds(), message })
    if (!all) throw error
    failures.push({
      groups: [group].flat().filter((wanted) => groups.has(wanted)),
      name,
      message,
      excerpt: errorExcerpt(await stageLog(from)),
    })
    console.log(`✗ ${name} : ${message}`)
    return
  }
  stageResults.push({ name, ok: true, seconds: seconds() })
  console.log(`✓ ${name} (${seconds().toFixed(1)} s)`)
}
/** A stage's part of the log, from where it began. @param {number} from */
async function stageLog(from) {
  const text = await readFile(logPath)
  return text.subarray(from).toString('utf8')
}
const payload = (args, env = base) =>
  run(
    'node',
    ['--import', 'tsx', 'node_modules/payload/bin.js', '--disable-transpile', ...args],
    env,
  )
async function freePort() {
  const server = createServer()
  await new Promise((done, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', done)
  })
  const port = server.address().port
  await new Promise((done) => server.close(done))
  return port
}
async function withServer(mode, env, action) {
  await repositoryRead
  const port = await freePort()
  const origin = `http://127.0.0.1:${port}`
  const serverEnv = {
    ...env,
    APP_URL: origin,
    TEST_ORIGIN: origin,
    NODE_ENV: mode === 'start' ? 'production' : 'development',
  }
  // Its own log too, for a test that checks what the server wrote (SERVER_LOG).
  const serverLog = join(directory, `server-${String(port)}.log`)
  const server = launch(
    'node',
    ['node_modules/next/dist/bin/next', mode, '--hostname', '127.0.0.1', '--port', String(port)],
    serverEnv,
    serverLog,
  )
  try {
    const deadline = Date.now() + 120000 * patience
    while (true) {
      if (server.exitCode !== null || server.signalCode !== null)
        throw new Error('Next.js a quitté avant de devenir disponible')
      try {
        const response = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(3000) })
        if (response.ok) break
      } catch {}
      if (Date.now() > deadline) throw new Error('Next.js indisponible après 120 s')
      await new Promise((done) => setTimeout(done, 400))
    }
    await action({ ...serverEnv, NODE_ENV: 'test', SERVER_LOG: serverLog })
  } finally {
    await stop(server)
  }
}
const databases = new Set()
/** The build folders of the browser parts, removed with the run's. @type {string[]} */
const partBuilds = []
// One CREATE DATABASE at a time from the template, whatever the stages running side by side.
let creating = Promise.resolve()
function createDatabase(name) {
  const created = creating.then(() => createOne(name))
  creating = created.catch(() => {})
  return created
}
async function createOne(name) {
  await run('docker', [
    'exec',
    container,
    'psql',
    '-U',
    'app',
    '-d',
    'postgres',
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `CREATE DATABASE app_${name}_test TEMPLATE app_template_test;`,
  ])
  databases.add(name)
}
// The static lane first writes the generated types and import map, then reads the whole folder
// (TypeScript, ESLint, Prettier): until it is done, no build nor server starts beside it. A server
// would see the generated files half written; and Prettier walks every folder before it applies
// .prettierignore, so the thousands of files a development server writes in .test-build/ kept
// `prettier --check .` past its limit (9 December 2026).
/** @type {() => void} */
let readDone = () => {}
const repositoryRead = groups.has('static')
  ? new Promise((done) => {
      readDone = done
    })
  : Promise.resolve()
// What the site's hooks receive; the database helpers join once the template is migrated.
const suite = { stage, run, payload, withServer, directory, build }
/**
 * Runs `tasks` one after the other; the first failure stops the run, unless `--au-bout` lets every
 * stage note its failure and go on (stage()).
 * @param {(() => Promise<void>)[]} tasks
 */
async function inOrder(tasks) {
  for (const task of tasks) await task()
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    interrupted = true
    for (const child of children) void stop(child)
  })
try {
  await mkdir(resolve(build), { recursive: true })
  if (audit) await mkdir(audit, { recursive: true })
  await writeFile(
    base.NEXT_TSCONFIG_PATH,
    JSON.stringify({
      extends: './tsconfig.json',
      include: ['next-env.d.ts', 'src/**/*.ts', 'src/**/*.tsx', 'tests/**/*.ts', 'tests/**/*.tsx'],
    }),
  )
  const staticLane = async () => {
    try {
      if (staticShare(1))
        await stage('static', 'Types générés, TypeScript et lint', async () => {
          await payload(['generate:types'])
          // CI diffs the generated types: a schema that depends on the environment (payload-totp
          // turned off) would rewrite them without the TOTP fields (tests/totp.test.ts).
          if (
            !/^\s+hasTotp\?: boolean \| null;$/m.test(
              await readFile('src/payload-types.ts', 'utf8'),
            )
          )
            throw new Error('src/payload-types.ts généré sans hasTotp (payload-totp désactivé ?)')
          await payload(['generate:importmap'])
          await run('pnpm', ['type-check'])
          await run('pnpm', ['lint'])
          await run('pnpm', ['format:check'])
        })
    } finally {
      readDone()
    }
    // With coverage-floor.json, the same tests with their coverage: no fall of more than a point
    // under its floor (90 % at most).
    if (staticShare(2))
      await stage(
        'static',
        'Domaine, cas d’usage, architecture, adaptateurs et composants React',
        () =>
          existsSync('coverage-floor.json')
            ? run('node', ['scripts/coverage-floor.mjs', '.'], base, UNIT_STAGE_TIMEOUT_MS)
            : run(
                'node',
                ['--import', 'tsx', '--test', 'tests/*.test.ts', 'tests/*.test.tsx'],
                base,
                UNIT_STAGE_TIMEOUT_MS,
              ),
      )
    if (!staticShare(1)) return
    // The repository's tools as on a runner (no git identity, a fresh HOME, CI set) are proved by
    // the Linux rehearsal, `pnpm test --comme-ci` (tests/support/comme-ci.mjs), not on every run.
    // Dead code (knip.config.ts) as a ratchet on the site's dead-code.json; off without it.
    if (existsSync('dead-code.json'))
      await stage(
        'static',
        'Code mort (knip) : rien de nouveau, le stock ne fait que baisser',
        () => run('node', ['scripts/dead-code.mjs']),
      )
    // The newest migration snapshot follows the schema: `migrate:create`'s own diff, without a
    // database (migrations-cliche-a-jour, 15 December 2026). Apart from the unit tests: it loads the
    // whole site, which would skew their coverage.
    if (existsSync('src/migrations'))
      await stage('static', 'Dernier cliché des migrations (migrate:create, sans base)', () =>
        run('node', ['--import', 'tsx', '--test', 'tests/migrations-cliche.check.ts']),
      )
    // The design system's tools, once the site has them (site.config.json, `designSystem`): off
    // for a site without (scripts/design-system/reglages.mjs).
    for (const tool of staticTools('.'))
      await stage('static', tool.nom, () => run('node', tool.commande))
    // The app and shared packages a site added (mobile/, packages/*): their own type-check, lint
    // and unit tests with coverage, a unit stage: the unit tests' limit (tests/stage-limits.test.ts).
    for (const workspace of await workspaceChecks('.'))
      await stage('static', `Espace ${workspace.name} : vérifications (check)`, () =>
        run('pnpm', ['--dir', workspace.dir, 'run', 'check'], base, UNIT_STAGE_TIMEOUT_MS),
      )
    await stage('static', 'Scripts de déploiement (tests locaux)', () =>
      run('python3', ['-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_*.py']),
    )
    await siteSuite.staticStages(suite)
  }
  const password = randomBytes(24).toString('hex')
  const containerStage = () =>
    stage(
      ['database', 'web', 'browser', 'performance'],
      'PostgreSQL éphémère et migrations réelles',
      async () => {
        await run(
          'docker',
          [
            'run',
            '--rm',
            '-d',
            '--name',
            container,
            '--label',
            `${slug}.test-suite=true`,
            // The data in memory, never in a Docker volume: an anonymous volume per run was left on
            // the disk (about 400 MB each, 35 GB a day with parallel suites, 14 December 2026).
            '--tmpfs',
            '/var/lib/postgresql',
            // On 127.0.0.1 here and in the Linux rehearsal (comme-ci.mjs, databaseNetwork).
            ...databaseNetwork(process.env.TEST_COMME_CI_CONTAINER),
            '-e',
            'POSTGRES_PASSWORD',
            '-e',
            'POSTGRES_USER=app',
            '-e',
            'POSTGRES_DB=app_template_test',
            'postgres:18.7-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5',
            ...auditPostgresArgs(audit),
          ],
          { ...base, POSTGRES_PASSWORD: password },
        )
        containerStarted = true
        const rehearsal = process.env.TEST_COMME_CI_CONTAINER
        const database = databaseEndpoint({
          rehearsal,
          published: rehearsal ? '' : await capture('docker', ['port', container, '5432/tcp']),
        })
        base.DATABASE_URL = `postgresql://app:${password}@${database.host}:${database.port}/app_template_test`
        for (let attempt = 0; ; attempt++) {
          try {
            await capture('docker', [
              'exec',
              container,
              'pg_isready',
              '-U',
              'app',
              '-d',
              'app_template_test',
            ])
            break
          } catch {
            if (attempt >= 40) throw new Error('PostgreSQL indisponible')
            await new Promise((done) => setTimeout(done, 500))
          }
        }
        // In the template, so that every database of the run inherits it (pg_stat_statements), in
        // its own schema: the migrations test compares the public schema with the configuration.
        // The image restarts its server once after initdb: pg_isready may have answered the first.
        for (let attempt = 0; audit; attempt++) {
          try {
            await capture('docker', [
              'exec',
              container,
              'psql',
              '-U',
              'app',
              '-d',
              'app_template_test',
              '-c',
              AUDIT_EXTENSION_SQL,
            ])
            break
          } catch (error) {
            if (attempt >= 20) throw error
            await new Promise((done) => setTimeout(done, 500))
          }
        }
        await payload(['migrate'])
        for (const name of [
          'socle',
          'commerce',
          'accounts',
          'accounts_http',
          'migration',
          'public',
          'http',
          'browser',
          'performance',
        ])
          await createDatabase(name)
      },
    )
  const environment = (name) => ({
    ...base,
    DATABASE_URL: base.DATABASE_URL.replace('app_template_test', `app_${name}_test`),
    MEDIA_DIR: join(directory, name),
  })
  // Local API scripts that act as an administrator without a browser session run with payload-totp
  // disabled (honoured only with NODE_ENV=test). Next.js servers always run with it.
  const withoutTotp = (env) => ({ ...env, PAYLOAD_TOTP_DISABLED: 'true' })
  // A fresh database for a stage of the site, created on first use from the migrated template.
  const database = async (name) => {
    if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error(`Nom de base invalide : ${name}`)
    if (!databases.has(name)) await createDatabase(name)
    return environment(name)
  }
  // A seeded site open to visitors on the production build, as the accounts HTTP stage runs it.
  const openSite = async (name, env, action) => {
    const siteEnv = {
      ...(await database(name)),
      ACCOUNTS_TEST_MAILBOX: join(directory, `${name}-mailbox.jsonl`),
      ACCOUNTS_TEST_MAILBOX_LOCAL_PRODUCTION: 'true',
      ...env,
    }
    await payload(['run', 'src/scripts/seed.ts'], withoutTotp(siteEnv))
    await payload(['run', 'tests/performance.setup.ts'], withoutTotp(siteEnv))
    await withServer('start', siteEnv, action)
  }
  Object.assign(suite, { database, openSite, environment, withoutTotp })
  const serverLane = async () => {
    await stage(
      'database',
      'Intégration PostgreSQL : comptes, invitations, autorisations, contenus et médias',
      async () => {
        const env = withoutTotp(environment('socle'))
        await payload(['run', 'src/scripts/seed.ts'], env)
        await payload(['run', 'tests/socle.integration.ts'], env)
        await payload(['run', 'tests/admin-accounts.integration.ts'], env)
      },
    )
    await stage(
      'database',
      'Intégration commerce : commandes, paiements, concurrence et rétention',
      () => payload(['run', 'tests/commerce.integration.ts'], withoutTotp(environment('commerce'))),
      // Orders without a payment module cannot be paid: this suite exercises the payment.
      ['tests/commerce.integration.ts', 'src/modules/payments-stripe/module.ts'],
    )
    await stage(
      'database',
      'Intégration comptes : schéma auth migré, aucune migration Better Auth en attente',
      async () => {
        // Visitor sessions against Payload's own collections, with payload-totp on and then off.
        await payload(['run', 'tests/accounts.integration.ts'], environment('accounts'))
        await payload(
          ['run', 'tests/accounts.integration.ts'],
          withoutTotp(environment('accounts')),
        )
      },
      ['tests/accounts.integration.ts'],
    )
    await stage('database', 'Migrations : base vide migrée, aucune migration en attente', () =>
      payload(['run', 'tests/migrations.integration.ts'], environment('migration')),
    )
    await siteSuite.databaseStages(suite)
    await stage(
      ['web', 'performance', 'browser'],
      'Build de production sans base disponible',
      async () => {
        await repositoryRead
        await run(
          'pnpm',
          ['build'],
          {
            ...base,
            NODE_ENV: 'production',
            // Like the image build: neither a database nor the accounts secret exists at build time.
            BETTER_AUTH_SECRET: '',
            DATABASE_URL: 'postgresql://build:build@127.0.0.1:1/build_test',
          },
          BUILD_STAGE_TIMEOUT_MS,
        )
      },
    )
    await stage(
      'web',
      'Build : la trace de l’instrumentation sans outils de build (ni esbuild, ni drizzle-kit, ni TypeScript)',
      () =>
        run('node', ['--import', 'tsx', '--test', 'tests/server-trace.check.ts'], {
          ...base,
          NEXT_DIST_DIR: build,
        }),
      ['tests/server-trace.check.ts', 'src/instrumentation.ts'],
    )
    await stage(
      'web',
      'Pages FR/EN et administration (double authentification) sur le build de production',
      () =>
        // KIT_UPLOAD_PROBE: the kit's probe of the routes read as a stream answers here, and only here.
        withServer('start', { ...environment('public'), KIT_UPLOAD_PROBE: '1' }, async (env) => {
          await payload(['run', 'tests/public-site.integration.ts'], withoutTotp(env))
          await run('node', ['--import', 'tsx', 'tests/upload-routes.http.ts'], env)
          // The site's own home test (perSite), when it has one.
          if (existsSync('tests/site-home.integration.ts'))
            await payload(['run', 'tests/site-home.integration.ts'], withoutTotp(env))
          await payload(['run', 'tests/admin-access.integration.ts'], withoutTotp(env))
        }),
    )
    await stage(
      'web',
      'Tâches : lancées au démarrage du serveur, sans visite de l’administration (build de production)',
      async () => {
        const env = await database('jobs')
        await withServer('start', { ...env, JOBS_AUTORUN: 'true' }, (env) =>
          // The test's own Payload never runs jobs: only the server's may.
          payload(['run', 'tests/jobs-autorun.http.ts'], { ...env, JOBS_AUTORUN: 'false' }),
        )
      },
      ['tests/jobs-autorun.http.ts', 'src/instrumentation.ts'],
    )
    await stage(
      'web',
      'API HTTP : collections privées, accès à une commande et paiement simulé',
      async () => {
        const env = {
          ...environment('http'),
          NEXT_DIST_DIR: `${build}/http`,
          DEMO_ORDER_FILE: join(directory, 'http-order.json'),
        }
        await payload(['run', 'src/scripts/commerce-demo.ts'], env)
        await withServer('dev', env, (env) =>
          run('node', ['--import', 'tsx', 'tests/commerce.http.ts'], env),
        )
      },
      [
        'tests/commerce.http.ts',
        'src/scripts/commerce-demo.ts',
        'src/modules/payments-stripe/module.ts',
      ],
    )
    await stage(
      'web',
      'API HTTP comptes : lien magique, lien usagé ou expiré, limite de débit (build de production)',
      async () => {
        const env = {
          ...environment('accounts_http'),
          // The sign-in emails of this server only; honoured in production for a loopback APP_URL.
          ACCOUNTS_TEST_MAILBOX: join(directory, 'accounts-mailbox.jsonl'),
          ACCOUNTS_TEST_MAILBOX_LOCAL_PRODUCTION: 'true',
        }
        // A seeded site open to visitors (maintenance is on by default); one case turns it back on.
        await payload(['run', 'src/scripts/seed.ts'], withoutTotp(env))
        await payload(['run', 'tests/performance.setup.ts'], withoutTotp(env))
        await withServer('start', env, async (env) => {
          await run('node', ['--import', 'tsx', 'tests/accounts.http.ts'], env)
          // A visitor on /admin, payload-totp active (spec, point 3).
          await run('node', ['--import', 'tsx', 'tests/accounts-admin.http.ts'], {
            ...env,
            ADMIN_TOTP: 'active',
          })
        })
      },
      ['tests/accounts.http.ts', 'tests/accounts-admin.http.ts'],
    )
    await stage(
      'web',
      'Visiteur sur /admin, double authentification contournée (administrateur local, next dev)',
      async () => {
        // The local administrator's bypass needs next dev and a local database named *_dev.
        const name = 'app_accounts_admin_dev'
        await run('docker', [
          'exec',
          container,
          'psql',
          '-U',
          'app',
          '-d',
          'postgres',
          '-v',
          'ON_ERROR_STOP=1',
          '-c',
          `CREATE DATABASE ${name} TEMPLATE app_template_test;`,
        ])
        const env = {
          ...base,
          DATABASE_URL: base.DATABASE_URL.replace('app_template_test', name),
          MEDIA_DIR: join(directory, 'accounts_admin'),
          NEXT_DIST_DIR: `${build}/http`,
          PAYLOAD_TOTP_LOCAL_DEV_BYPASS: 'true',
          ACCOUNTS_TEST_MAILBOX: join(directory, 'accounts-admin-mailbox.jsonl'),
        }
        // Seeded, then open to visitors (the magic link is refused during maintenance).
        await payload(['run', 'src/scripts/seed.ts'], env)
        await run('docker', [
          'exec',
          container,
          'psql',
          '-U',
          'app',
          '-d',
          name,
          '-v',
          'ON_ERROR_STOP=1',
          '-c',
          'UPDATE site_settings SET maintenance = false;',
        ])
        await withServer('dev', env, (env) =>
          run('node', ['--import', 'tsx', 'tests/accounts-admin.http.ts'], {
            ...env,
            ADMIN_TOTP: 'bypassed',
          }),
        )
      },
      ['tests/accounts-admin.http.ts'],
    )
    await siteSuite.webStages(suite)
  }
  /** A part of the browser journeys: its own database, folder and development server. */
  const browserPart = async (part) => {
    const alone = runParts.length === 1
    const partDirectory = alone ? directory : join(directory, `browser-${part.index}`)
    await mkdir(partDirectory, { recursive: true })
    // Its builds beside the production build's folder, never in it: `pnpm build`, in the web lane
    // beside it, empties that folder, and deleted the parts' development servers' files as they
    // ran (9 December 2026). The site's stages of this part build there too (`build`).
    const partBuild = `${build}-browser-${part.index}`
    partBuilds.push(partBuild)
    const partSuite = { ...suite, directory: partDirectory, build: partBuild }
    const label = part.total > 1 ? ` (part ${part.index}/${part.total})` : ''
    await stage(
      'browser',
      `Navigateur${label} : accessibilité, mobile, parcours de commande et compte visiteur (Chromium)`,
      async () => {
        const env = {
          ...(await database(alone ? 'browser' : `browser_${part.index}`)),
          DEMO_ORDER_FILE: join(partDirectory, 'browser-order.json'),
          // The journeys run on the production build (série 62, 29 December 2026): one build per
          // run, served by next start, whose memory stays flat, where one next dev for the whole
          // group kept every route it compiled and was killed past 9 GB. What a production server
          // refuses, this one allows for a loopback APP_URL only: the test mailbox, and payments
          // simulated (src/modules/payments-stripe/configuration.ts).
          ACCOUNTS_TEST_MAILBOX_LOCAL_PRODUCTION: 'true',
          COMMERCE_SIMULATED_LOCAL_PRODUCTION: 'true',
          // The visitor emails of the account journey (tests/e2e/accounts.spec.ts); development server.
          ACCOUNTS_TEST_MAILBOX: join(partDirectory, 'browser-mailbox.jsonl'),
          ...siteSuite.browser.env(partSuite),
        }
        // No journey in this part (fewer files than parts): nothing to start.
        if (!playwrightArgs.length && !part.files.length) return
        // The demo order of the order journey (tests/e2e/orders.spec.ts), while orders and a payment
        // module are kept: the demo opens a payment, which orders alone refuses.
        if (
          existsSync('src/scripts/commerce-demo.ts') &&
          existsSync('src/modules/payments-stripe/module.ts')
        )
          await payload(['run', 'src/scripts/commerce-demo.ts'], env)
        // Seeded and open to visitors with or without orders (maintenance is on by default): the
        // account journey and the public pages are tested as visitors see them.
        await payload(['run', 'src/scripts/seed.ts'], withoutTotp(env))
        await payload(['run', 'tests/performance.setup.ts'], withoutTotp(env))
        await siteSuite.browser.setup(partSuite, env)
        // In CI, the flaky tests (failed, then passed on their retry) become warning annotations
        // on the job, printed here: tests/support/ci-reporter.mjs writes them to this file.
        const flakyFile = join(partDirectory, 'playwright-flaky.json')
        // Every result, for the flaky-test detector's history (`history` above; never in CI).
        const resultsFile = history ? join(partDirectory, 'playwright-results.json') : null
        const currentFile = join(partDirectory, 'playwright-current.json')
        try {
          await withServer('start', env, (env) =>
            run(
              'node',
              [
                'node_modules/@playwright/test/cli.js',
                'test',
                ...(playwrightArgs.length ? playwrightArgs : partArgs(part)),
              ],
              {
                ...env,
                E2E_ORIGIN: env.TEST_ORIGIN,
                // In CI, a folder the job keeps when the part fails (ci.yml, upload-artifact).
                E2E_OUTPUT_DIR: process.env.E2E_REPORT_DIR || join(partDirectory, 'playwright'),
                E2E_CURRENT_FILE: currentFile,
                E2E_FLAKY_FILE: flakyFile,
                ...(resultsFile ? { E2E_RESULTS_FILE: resultsFile } : {}),
                ...(part.total > 1 ? { E2E_SHARD: `${part.index}/${part.total}` } : {}),
              },
              siteSuite.browser.timeout,
            ),
          )
        } finally {
          if (existsSync(flakyFile))
            for (const line of JSON.parse(await readFile(flakyFile, 'utf8'))) console.log(line)
          if (history && resultsFile && existsSync(resultsFile)) {
            const results = JSON.parse(await readFile(resultsFile, 'utf8'))
            // Durations from a whole part only, at the machine's own speed: what `pnpm test
            // --durees` balances the parts with (never some journeys, repeated or slowed).
            const whole = !playwrightArgs.length && !process.env.TEST_COMME_CI
            appendHistory(
              history.file,
              whole ? results : results.map((result) => ({ ...result, duration: undefined })),
              history,
            )
          }
        }
      },
    )
    // The site's own browser stages (tests/site-suite.mjs), with this part's journeys.
    await siteSuite.browser.stages(partSuite, part)
  }
  const browserLane = async () => {
    if (!groups.has('browser')) return
    await inOrder(runParts.map((part) => () => browserPart(part)))
  }
  await inOrder([
    staticLane,
    async () => {
      await containerStage()
      await inOrder([serverLane, browserLane])
    },
  ])
  await stage(
    'performance',
    'Budget de performance : Lighthouse mobile sur le build de production (Chromium)',
    async () => {
      // Measured as once opened to the public: indexing on (PUBLIC_INDEXING), maintenance off.
      const env = { ...environment('performance'), PUBLIC_INDEXING: 'true' }
      const report = join(directory, 'performance.md')
      await payload(['run', 'src/scripts/seed.ts'], withoutTotp(env))
      await payload(['run', 'tests/performance.setup.ts'], withoutTotp(env))
      try {
        await withServer('start', env, (env) =>
          run(
            'node',
            ['--import', 'tsx', 'tests/performance.ts'],
            {
              ...env,
              PERFORMANCE_REPORT: report,
              ...(audit ? { PERFORMANCE_JSON: join(audit, 'lighthouse.json') } : {}),
            },
            BUILD_STAGE_TIMEOUT_MS,
          ),
        )
      } finally {
        if (existsSync(report)) console.log(await readFile(report, 'utf8'))
      }
      if (audit)
        await run('node', [
          'scripts/audit/web.mjs',
          '--build',
          build,
          '--sortie',
          join(audit, 'paquet-web.json'),
        ])
    },
  )
  const elapsed = Math.round((Date.now() - suiteStart) / 1000)
  console.log(
    `\nDurée : ${Math.floor(elapsed / 60)} min ${String(elapsed % 60).padStart(2, '0')} s.`,
  )
  // The groups this run passed, its folder clean and on one commit from start to end: the next run
  // and the release need not run them again (tâche T, décision du porteur du 9 décembre 2026 : « ne
  // pas rejouer un contrôle déjà vert sur le même code »). Never for some journeys or a shard.
  const endState = startState ? workingState('.') : null
  if (startState && !startState.clean)
    console.log(
      `Dossier modifié au départ : cette suite ne sera pas notée (${startState.changes.slice(0, 8).join(' ; ')}).`,
    )
  const sameCode =
    startState?.clean &&
    endState?.clean &&
    startState.head === endState.head &&
    !shard &&
    !playwrightArgs.length
  const green = [...groups].filter(
    (group) => !failures.some((failure) => failure.groups.includes(group)),
  )
  if (failures.length) {
    process.exitCode = 1
    console.error(`\n${failureSummary(failures, logPath)}`)
    if (sameCode && endState && green.length) {
      recordGroups(testedRecord('.'), endState.head, green)
      console.log(
        `Groupes verts notés sur ${endState.head.slice(0, 7)} (${green.join(', ')}) : après la correction, pnpm test ne rejoue que les rouges et ce que la correction touche.`,
      )
    }
  } else {
    console.log(
      `\nTous les tests sont passés${requested || target ? ` (groupes : ${[...groups].join(', ') || 'aucun'})` : ''}.`,
    )
    // Only a run where every stage passed counts for a release (never one --au-bout let go on).
    if (startState && endState) {
      // Some journeys only (Playwright's arguments after `--`): never a full run.
      const part = requested ?? (playwrightArgs.length ? 'browser' : undefined)
      if (sameCode && requested) recordGroups(testedRecord('.'), endState.head, green)
      if (runCounts({ requested: part, shard, before: startState, after: endState })) {
        recordTested(testedRecord('.'), endState.head, new Date(), target)
        console.log(
          target
            ? `Commit ${endState.head.slice(0, 7)} vérifié par une suite ciblée depuis ${target.base.slice(0, 7)} : pnpm test ne le rejouera pas ; une release demande pnpm test --complet.`
            : `Commit ${endState.head.slice(0, 7)} vérifié en entier : pnpm release --pousser l’accepte.`,
        )
      } else if (!requested && !shard) {
        const why =
          startState.head !== endState.head
            ? `commit changé (${startState.head.slice(0, 7)} → ${endState.head.slice(0, 7)})`
            : `fichiers modifiés ${startState.clean ? 'pendant' : 'avant'} la suite : ${[...startState.changes, ...endState.changes].slice(0, 8).join(' ; ')}`
        console.log(`Ce passage n’est pas noté (pnpm release ne le compte pas) : ${why}.`)
      }
    }
  }
} catch (error) {
  process.exitCode = 1
  console.error(`\nÉchec : ${error.message}`)
  const output = await readFile(logPath, 'utf8')
  console.error(output.split('\n').slice(-100).join('\n'))
  console.error(`Journal complet de la suite (le dernier passage, gardé) : ${logPath}`)
} finally {
  await Promise.all([...children].map(stop))
  reportFlaky()
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      stagesSummary(stageResults, { part: [requested, shard].filter(Boolean).join(' ') }),
    )
  // What the run asked of PostgreSQL, before its container goes, even after a failure.
  if (audit && containerStarted && base.DATABASE_URL?.includes('app_template_test'))
    try {
      await run('node', [
        'scripts/audit/database.mjs',
        '--requetes',
        '--url',
        base.DATABASE_URL,
        '--sortie',
        join(audit, 'requetes.json'),
      ])
    } catch (error) {
      console.error(`Requêtes de la suite non relevées : ${error.message}`)
      process.exitCode = 1
    }
  if (containerStarted) {
    try {
      await capture('docker', ['rm', '-f', '-v', container])
    } catch {
      console.error(`Nettoyage Docker impossible : ${container}`)
      process.exitCode = 1
    }
  }
  await log.close()
  await rm(base.NEXT_TSCONFIG_PATH, { force: true })
  await rm(resolve(build), { recursive: true, force: true })
  for (const partBuild of partBuilds) await rm(resolve(partBuild), { recursive: true, force: true })
  await rm(directory, { recursive: true, force: true })
}
