#!/usr/bin/env node
/**
 * One test suite at a time on this machine, all working folders and sites together. A suite takes
 * a lock file before it starts and waits, with a message, while another one holds it:
 *
 *   « En attente de la suite de pnpm test (autre-dossier), lancée il y a 3 min (pid 4242)… »
 *
 * - `tests/run.mjs` takes it for the whole run; its children (the node tests, an app's `check`)
 *   inherit TEST_SUITE_LOCK_HOLDER and do not wait for their own parent.
 * - Anything else runs under it with the CLI: `node scripts/test-lock.mjs <command> [args…]`
 *   (an app's Jest, say). The exit code and Ctrl+C go through.
 * - A suite started without the lock (a branch from before it, a Jest run by hand) is seen in the
 *   process list and waited for too.
 * - A lock left by a process that died (kill -9, a reboot) is taken over.
 * - CI runs each job on its own machine: no lock there (CI set), nor with TEST_SUITE_LOCK=off.
 *
 * The lock lives in ~/.cache/test-suites/ (TEST_SUITE_LOCK_DIR to move it), outside every working
 * folder: two worktrees of the same repository see the same lock. Standard library only.
 */
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { constants, homedir } from 'node:os'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HOLDER = 'TEST_SUITE_LOCK_HOLDER'

/** Node options followed by their value: the script node runs comes after them. */
const NODE_VALUE_OPTIONS = new Set([
  '--import',
  '--require',
  '-r',
  '--loader',
  '--experimental-loader',
  '--conditions',
  '-C',
  '--env-file',
  '--test-reporter',
  '--test-reporter-destination',
])
/** Scripts that run tests: this runner, Jest and its workers, Lighthouse. */
const TEST_SCRIPTS =
  /(^|\/)tests\/run\.mjs$|(^|\/)jest(\/bin\/jest)?(\.js)?$|jest-worker\/.+\/processChild\.js$|(^|\/)lighthouse(\/cli\/index\.js)?$/

/**
 * Whether a process runs tests, from the program it is and the script it runs, never from words
 * of its command line (`prettier --write tests/run.mjs` runs no test).
 * @param {string} command
 */
export function isTestRunner(command) {
  const [program = '', ...args] = command.trim().split(/\s+/)
  const name = program.split('/').at(-1) ?? ''
  if (name === 'java' || name === 'maestro') return /maestro/.test(command) && args.includes('test')
  if (name === 'jest') return true
  if (name === 'playwright') return args[0] === 'test'
  if (!/^node\d*$/.test(name)) return false
  if (args.includes('--test')) return true
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? ''
    if (NODE_VALUE_OPTIONS.has(arg)) index++
    else if (!arg.startsWith('-')) {
      if (/@playwright\/test\/cli\.js$|(^|\/)playwright$/.test(arg))
        return args[index + 1] === 'test'
      return TEST_SCRIPTS.test(arg)
    }
  }
  return false
}

/** @typedef {{ pid: number, ppid: number, command: string }} ProcessEntry */

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/** @returns {ProcessEntry[]} */
export function listProcesses() {
  return execFileSync('ps', ['-Ao', 'pid=,ppid=,command='], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map(([, pid, ppid, command]) => ({ pid: Number(pid), ppid: Number(ppid), command }))
}

/** @param {number} pid */
export function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

/**
 * The suites running outside the lock: test runners that are neither this process, its ancestors,
 * the lock holder or a suite waiting for it, nor one of their descendants.
 * @param {ProcessEntry[]} processes
 * @param {Set<number>} managed the suites waiting for the lock
 * @param {number} [self]
 * @returns {ProcessEntry[]}
 */
export function outsideSuites(processes, managed, self = process.pid) {
  const parent = new Map(processes.map((entry) => [entry.pid, entry.ppid]))
  const ancestors = new Set()
  for (let pid = self; pid && !ancestors.has(pid); pid = parent.get(pid)) ancestors.add(pid)
  const underManaged = (pid) => {
    for (let seen = 0; pid && seen < 64; pid = parent.get(pid), seen++)
      if (managed.has(pid) || pid === self) return true
    return false
  }
  return processes.filter(
    (entry) =>
      isTestRunner(entry.command) &&
      !ancestors.has(entry.pid) &&
      !underManaged(entry.pid) &&
      // A shell that only names them (`zsh -c "… pnpm test …"`, a wait loop) runs none of them.
      !/^(\S*\/)?(ba|z)?sh -c /.test(entry.command) &&
      !/\bgrep\b/.test(entry.command),
  )
}

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

const minutes = (since) => Math.max(0, Math.round((Date.now() - Date.parse(since)) / 60000))

/**
 * Work a holder does outside this machine's processes (a container of `pnpm test --comme-ci`): this
 * lock does not judge a holder's activity, so it is noted nowhere. A site whose lock does (a gate
 * that stops a frozen place) reports it there under the same names.
 * @type {(seconds: number, pid?: number) => void} `seconds`: the CPU seconds done so far elsewhere
 */
export const reportWork = (seconds, pid) => delegate?.reportWork?.(seconds, pid)
/** @type {(pid?: number) => void} */
export const forgetWork = (pid) => delegate?.forgetWork?.(pid)

/**
 * The site's lock this process asked, when the machine has one (machineGate): its reportWork and
 * forgetWork go there.
 * @type {{ reportWork?: (seconds: number, pid?: number) => void, forgetWork?: (pid?: number) => void } | null}
 */
let delegate = null

/**
 * A machine whose suites go through a gate a site installed (kit-suite-par-la-porte, 25 December
 * 2026): the site's own scripts/test-lock.mjs, named by TEST_SUITE_GATE or by the file
 * `test-lock.json` (`{ "module": "<absolute path>" }`) the site writes in the machine's folder
 * (MACHINE_DIR, else ~/.cache/machine). A suite of this kit then asks that gate too, instead of the
 * lock file below: the kit and the site never wait on each other's ways. Without one (no variable,
 * no file, a path that is not absolute or gone, this very file, TEST_SUITE_GATE=off): null, the
 * lock file.
 * @returns {string | null} the gate's absolute path
 */
export function machineGate({ env = process.env, home = homedir() } = {}) {
  if (env.TEST_SUITE_GATE === 'off') return null
  const folder = env.MACHINE_DIR ?? join(home, '.cache', 'machine')
  const named = env.TEST_SUITE_GATE ?? readJson(join(folder, 'test-lock.json'))?.module
  if (typeof named !== 'string' || !isAbsolute(named) || !existsSync(named)) return null
  return resolve(named) === resolve(fileURLToPath(import.meta.url)) ? null : named
}

/**
 * Waits for the machine's test lock, then holds it until `release()` or the end of this process.
 * With a site's gate on the machine (machineGate), asks it instead, with the suite's `groups` and
 * `again` (tests/run.mjs), which a gate may weigh.
 * @param {{ name: string, dir?: string, pollMs?: number, say?: (text: string) => void,
 *   processes?: () => ProcessEntry[], groups?: string[], again?: boolean }} options
 * @returns {Promise<() => void>} release
 */
export async function acquireTestLock({
  name,
  groups,
  again,
  dir = process.env.TEST_SUITE_LOCK_DIR ?? join(homedir(), '.cache', 'test-suites'),
  pollMs = 2000,
  say = (text) => console.log(text),
  // TEST_SUITE_LOCK_PROCESSES=off: the lock file alone (the lock's own tests).
  processes = process.env.TEST_SUITE_LOCK_PROCESSES === 'off' ? () => [] : listProcesses,
}) {
  const none = () => {}
  if (process.env.CI || process.env.TEST_SUITE_LOCK === 'off') return none
  const gate = machineGate()
  if (gate) {
    delegate = await import(pathToFileURL(gate).href)
    return delegate.acquireTestLock({
      name,
      say,
      ...(groups ? { groups } : {}),
      ...(again === undefined ? {} : { again }),
    })
  }
  const lock = join(dir, 'lock.json')
  const waiting = join(dir, 'waiting')
  // The parent suite holds it already (tests/run.mjs → its node tests).
  const holder = Number(process.env[HOLDER])
  if (holder && alive(holder) && readJson(lock)?.pid === holder) return none
  try {
    mkdirSync(waiting, { recursive: true })
  } catch (error) {
    say(`Verrou des tests impossible à écrire (${dir} : ${error.code}) : la suite part sans lui.`)
    return none
  }
  const me = {
    pid: process.pid,
    name,
    cwd: basename(process.cwd()),
    since: new Date().toISOString(),
  }
  const mine = join(waiting, String(process.pid))
  writeFileSync(mine, JSON.stringify(me))
  let told = ''
  let toldAt = 0
  const tell = (key, text) => {
    // Once per holder, then every five minutes: a wait of an hour stays readable.
    if (key === told && Date.now() - toldAt < 300000) return
    told = key
    toldAt = Date.now()
    say(text)
  }
  try {
    for (;;) {
      const current = readJson(lock)
      if (current && alive(current.pid) && current.pid !== process.pid) {
        tell(
          `lock:${current.pid}`,
          `En attente de la suite de ${current.name} (${current.cwd}), lancée il y a ${minutes(current.since)} min (pid ${current.pid})…`,
        )
        await sleep(pollMs)
        continue
      }
      // A lock whose process died: taken over.
      if (current) rmSync(lock, { force: true })
      const managed = new Set(
        readdirSync(waiting)
          .map(Number)
          .filter((pid) => {
            if (alive(pid)) return true
            rmSync(join(waiting, String(pid)), { force: true })
            return false
          }),
      )
      const outside = outsideSuites(processes(), managed)
      if (outside.length) {
        const first = outside[0]
        tell(
          `ps:${first.pid}`,
          `En attente d'une suite lancée sans le verrou (pid ${first.pid} : ${first.command.slice(0, 120)})…`,
        )
        await sleep(pollMs)
        continue
      }
      try {
        writeFileSync(lock, JSON.stringify(me), { flag: 'wx' })
      } catch (error) {
        if (error.code === 'EEXIST') continue
        throw error
      }
      // Two suites taking over the same dead lock at the same instant: the last write wins.
      await sleep(Math.min(100, pollMs))
      if (readJson(lock)?.pid === process.pid) break
    }
  } finally {
    rmSync(mine, { force: true })
  }
  if (told) say('Verrou des tests pris, la suite démarre.')
  process.env[HOLDER] = String(process.pid)
  let released = false
  const release = () => {
    if (released) return
    released = true
    if (readJson(lock)?.pid === process.pid) rmSync(lock, { force: true })
  }
  process.once('exit', release)
  return release
}

// CLI: runs a command under the lock.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [command, ...args] = process.argv.slice(2)
  if (!command) {
    console.error('Usage : node scripts/test-lock.mjs <commande> [arguments…]')
    process.exit(2)
  }
  const release = await acquireTestLock({ name: [command, ...args].join(' ').slice(0, 80) })
  const child = spawn(command, args, { stdio: 'inherit' })
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
  child.on('error', (error) => {
    console.error(error.message)
    release()
    process.exit(127)
  })
  child.on('exit', (code, signal) => {
    release()
    process.exit(code ?? 128 + (constants.signals[signal] ?? 0))
  })
}
