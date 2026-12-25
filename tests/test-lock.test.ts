// The machine's test lock (scripts/test-lock.mjs): one suite at a time, the others wait.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { acquireTestLock, machineGate, outsideSuites, reportWork } from '../scripts/test-lock.mjs'

let dir = ''
const saved = { ...process.env }
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'test-lock-'))
  // The suite running these tests may hold the real lock, and CI turns the lock off.
  delete process.env['CI']
  delete process.env['TEST_SUITE_LOCK']
  delete process.env['TEST_SUITE_LOCK_HOLDER']
  // The machine's own gate, if a site wrote one (machineGate), stays out of these tests.
  delete process.env['TEST_SUITE_GATE']
  process.env['MACHINE_DIR'] = dir
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  process.env = { ...saved }
})

const lockFile = () => join(dir, 'lock.json')
const lockPid = () => (JSON.parse(readFileSync(lockFile(), 'utf8')) as { pid: number }).pid
const pidOf = (child: { pid?: number | undefined }) => {
  if (child.pid === undefined) throw new Error('processus sans pid')
  return child.pid
}
const holdLock = (pid: number, name = 'pnpm test') => {
  writeFileSync(
    lockFile(),
    JSON.stringify({ pid, name, cwd: 'autre-dossier', since: new Date().toISOString() }),
  )
}
const sleeper = () => spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'])
const deadPid = () => pidOf(spawnSync(process.execPath, ['-e', '']))
const options = (said: string[], processes = () => [] as never[]) => ({
  name: 'pnpm test',
  dir,
  pollMs: 20,
  say: (text: string) => said.push(text),
  processes,
})

void test('a free lock is taken at once, then released', async () => {
  const said: string[] = []
  const release = await acquireTestLock(options(said))
  assert.equal(lockPid(), process.pid)
  assert.equal(process.env['TEST_SUITE_LOCK_HOLDER'], String(process.pid))
  assert.deepEqual(said, [])
  release()
  assert.equal(existsSync(lockFile()), false)
})

void test('a held lock makes the suite wait, with the name of the other suite', async () => {
  const other = sleeper()
  try {
    holdLock(pidOf(other))
    const said: string[] = []
    let taken = false
    const waiting = acquireTestLock(options(said)).then((release) => {
      taken = true
      return release
    })
    await new Promise((done) => setTimeout(done, 150))
    assert.equal(taken, false)
    assert.match(said[0] ?? '', /^En attente de la suite de pnpm test \(autre-dossier\)/)
    assert.equal(said.length, 1, 'said once, not at every poll')
    // The other suite ends and lets go.
    rmSync(lockFile())
    const release = await waiting
    assert.equal(said.at(-1), 'Verrou des tests pris, la suite démarre.')
    release()
  } finally {
    other.kill()
  }
})

void test('the lock of a process that died is taken over', async () => {
  holdLock(deadPid())
  const said: string[] = []
  const release = await acquireTestLock(options(said))
  assert.equal(lockPid(), process.pid)
  assert.deepEqual(said, [])
  release()
})

void test('the children of the suite holding the lock do not wait for it', async () => {
  const other = sleeper()
  try {
    holdLock(pidOf(other))
    process.env['TEST_SUITE_LOCK_HOLDER'] = String(other.pid)
    const said: string[] = []
    const release = await acquireTestLock(options(said))
    release()
    assert.deepEqual(said, [])
    assert.equal(lockPid(), other.pid, 'left alone')
  } finally {
    other.kill()
  }
})

void test('a suite started without the lock is waited for', async () => {
  let list = [{ pid: 999_991, ppid: 1, command: 'node /x/node_modules/.bin/jest --coverage' }]
  const said: string[] = []
  const waiting = acquireTestLock(options(said, () => list as never[]))
  await new Promise((done) => setTimeout(done, 100))
  assert.match(said[0] ?? '', /^En attente d'une suite lancée sans le verrou \(pid 999991/)
  list = []
  const release = await waiting
  release()
})

void test('no lock in CI, nor with TEST_SUITE_LOCK=off', async () => {
  holdLock(process.pid)
  process.env['CI'] = 'true'
  ;(await acquireTestLock(options([])))()
  delete process.env['CI']
  process.env['TEST_SUITE_LOCK'] = 'off'
  ;(await acquireTestLock(options([])))()
  delete process.env['TEST_SUITE_LOCK']
  assert.equal(lockPid(), process.pid, 'neither waited for nor touched the lock')
  rmSync(lockFile())
  // An unwritable folder: the suite goes on, and says so.
  const blocked = join(dir, 'fichier')
  writeFileSync(blocked, '')
  const said: string[] = []
  const release = await acquireTestLock({ ...options(said), dir: join(blocked, 'verrou') })
  release()
  assert.match(said[0] ?? '', /^Verrou des tests impossible à écrire/)
})

void test('outside suites: test runners, not this process, its family, waiters or shells', () => {
  const me = 500
  const processes = [
    { pid: 1, ppid: 0, command: 'launchd' },
    { pid: 400, ppid: 1, command: 'node /x/pnpm.cjs test' },
    { pid: 450, ppid: 400, command: 'node tests/run.mjs' },
    { pid: me, ppid: 450, command: 'node --import tsx --test tests/a.test.ts' },
    // A suite waiting for the lock, and what it started.
    { pid: 600, ppid: 1, command: 'node ../scripts/test-lock.mjs jest' },
    { pid: 601, ppid: 600, command: 'node /m/node_modules/.bin/jest' },
    { pid: 700, ppid: 1, command: '/bin/zsh -c while pgrep -f tests/run.mjs; do sleep 5; done' },
    { pid: 701, ppid: 1, command: 'grep jest' },
    { pid: 702, ppid: 1, command: 'node /Applications/Visual Studio Code.app/extensionHost' },
    // Tools that only name a test file on their command line.
    { pid: 703, ppid: 1, command: '/opt/homebrew/bin/pnpm exec prettier --write tests/run.mjs' },
    { pid: 704, ppid: 1, command: 'node /x/node_modules/.bin/eslint scripts tests/run.mjs' },
    { pid: 705, ppid: 1, command: 'ugrep -G --hidden tests/run.mjs jest playwright test' },
    { pid: 706, ppid: 1, command: 'node --import tsx /x/scripts/migrations-rebase.mjs' },
    // Others, started without the lock.
    { pid: 800, ppid: 1, command: 'node tests/run.mjs --group=web' },
    {
      pid: 801,
      ppid: 1,
      command: 'node /m/node_modules/jest-worker/build/workers/processChild.js',
    },
    { pid: 802, ppid: 1, command: 'node node_modules/@playwright/test/cli.js test' },
    { pid: 803, ppid: 1, command: '/Users/n/.maestro/bin/maestro --device x test e2e' },
    { pid: 804, ppid: 1, command: 'node --import tsx --test tests/x.test.ts' },
    { pid: 805, ppid: 1, command: '/usr/bin/java -classpath /m/lib/* maestro.cli.AppKt test e2e' },
    { pid: 806, ppid: 1, command: 'node /m/node_modules/.bin/../jest/bin/jest.js --coverage' },
  ]
  assert.deepEqual(
    outsideSuites(processes, new Set([600]), me).map((entry) => entry.pid),
    [800, 801, 802, 803, 804, 805, 806],
  )
})

void test('the CLI runs a command under the lock and passes its exit code on', () => {
  mkdirSync(dir, { recursive: true })
  const env = { ...process.env, TEST_SUITE_LOCK_DIR: dir, TEST_SUITE_LOCK_PROCESSES: 'off' }
  const run = spawnSync(
    process.execPath,
    [
      'scripts/test-lock.mjs',
      process.execPath,
      '-e',
      `const l = require(${JSON.stringify(lockFile())}); process.exit(l.pid === process.ppid ? 3 : 4)`,
    ],
    { env, encoding: 'utf8' },
  )
  assert.equal(run.status, 3, run.stderr)
  assert.equal(existsSync(lockFile()), false)
})

/** A site's gate, as a site writes it: its own acquireTestLock and reportWork, which note what they get. */
const siteGate = (name = 'gate.mjs') => {
  const file = join(dir, name)
  writeFileSync(
    file,
    [
      'export const calls = []',
      'export async function acquireTestLock(options) {',
      "  calls.push(['acquire', { name: options.name, groups: options.groups, again: options.again }])",
      "  return () => calls.push(['release'])",
      '}',
      "export const reportWork = (seconds, pid) => calls.push(['work', seconds, pid])",
      "export const forgetWork = (pid) => calls.push(['forget', pid])",
    ].join('\n'),
  )
  return file
}
const pointTo = (file: string) => {
  writeFileSync(join(dir, 'test-lock.json'), JSON.stringify({ module: file }))
}
const callsOf = async (file: string) => ((await import(file)) as { calls: unknown[] }).calls

void test('kit-suite-par-la-porte: a gate a site wrote on the machine is asked, with the groups, and the lock file is never taken', async () => {
  const gate = siteGate()
  pointTo(gate)
  const said: string[] = []
  const release = await acquireTestLock({ ...options(said), groups: ['static'], again: false })
  assert.equal(existsSync(lockFile()), false)
  assert.equal(process.env['TEST_SUITE_LOCK_HOLDER'], undefined)
  reportWork(12, 4242)
  release()
  assert.deepEqual(await callsOf(gate), [
    ['acquire', { name: 'pnpm test', groups: ['static'], again: false }],
    ['work', 12, 4242],
    ['release'],
  ])
})

void test('kit-suite-par-la-porte: TEST_SUITE_GATE names the gate; off keeps the lock file', async () => {
  const gate = siteGate('named.mjs')
  process.env['TEST_SUITE_GATE'] = gate
  assert.equal(machineGate(), gate)
  pointTo(siteGate('pointed.mjs'))
  assert.equal(machineGate(), gate, 'the variable before the file')
  process.env['TEST_SUITE_GATE'] = 'off'
  assert.equal(machineGate(), null)
  const release = await acquireTestLock(options([]))
  assert.equal(lockPid(), process.pid)
  release()
})

void test('kit-suite-par-la-porte: a pointer to nothing, to a relative path or to this very file keeps the lock file', () => {
  pointTo(join(dir, 'gone.mjs'))
  assert.equal(machineGate(), null)
  pointTo('scripts/test-lock.mjs')
  assert.equal(machineGate(), null)
  pointTo(fileURLToPath(new URL('../scripts/test-lock.mjs', import.meta.url)))
  assert.equal(machineGate(), null)
  writeFileSync(join(dir, 'test-lock.json'), '{ pas du json')
  assert.equal(machineGate(), null)
})
