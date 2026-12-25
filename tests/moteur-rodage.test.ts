// scripts/moteur.mjs (part 3, was rodage.mjs): a new or changed journey (tests/e2e/*.spec.ts) has passed 2 times in a row
// under `pnpm test --comme-ci` before it goes into a batch, 5 if it was seen flaky (règle de rodage,
// 4 December 2026, 2 passages since 6 December 2026).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import {
  RUNS,
  appFingerprint,
  changedAppJourneys,
  changedJourneys,
  missingAppBreakIn,
  recordAppRun,
  fingerprint,
  missingBreakIn,
  recordBrokenIn,
} from '../scripts/moteur.mjs'
import { historyFile, readEntries, readHistory } from '../scripts/instables.mjs'
import { gitEnv, repository } from './support/git-repository'

void test('a journey counts once it passed 2 times (5 if seen flaky), and only as it is now', () => {
  const directory = mkdtempSync(join(tmpdir(), 'rodage-'))
  try {
    const record = historyFile(directory)
    const spec = join(directory, 'site.spec.ts')
    writeFileSync(spec, "test('a', () => {})\n")
    assert.equal(RUNS, 2)
    recordBrokenIn(record, [spec], 1, new Date('2026-12-04T12:00:00Z'))
    assert.deepEqual(missingBreakIn(record, [spec]), [spec], 'one run is not enough')
    recordBrokenIn(record, [spec], 2, new Date('2026-12-04T12:00:00Z'))
    assert.deepEqual(missingBreakIn(record, [spec]), [])
    // Seen flaky: 5 runs to prove it is cured.
    assert.deepEqual(missingBreakIn(record, [spec], new Set([spec])), [spec])
    recordBrokenIn(record, [spec], 5, new Date('2026-12-04T12:00:00Z'))
    assert.deepEqual(missingBreakIn(record, [spec], new Set([spec])), [])
    // A red comme-ci run starts it again from zero.
    recordBrokenIn(record, [spec], 0, new Date('2026-12-04T13:00:00Z'), false)
    assert.deepEqual(missingBreakIn(record, [spec]), [spec])
    recordBrokenIn(record, [spec], 2, new Date('2026-12-04T14:00:00Z'))
    assert.deepEqual(missingBreakIn(record, [spec]), [])
    // Changed afterwards: it has to pass again.
    writeFileSync(spec, "test('a', () => { expect(1).toBe(1) })\n")
    assert.deepEqual(missingBreakIn(record, [spec]), [spec])
    // The rodage lines live in the tests' history, never read as a test's result.
    assert.deepEqual(readHistory(record), [])
    assert.equal(readEntries(record).filter((entry) => entry['kind'] === 'rodage').length, 5)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

void test('the fingerprint is the content, whatever the folder (two worktrees agree)', () => {
  const one = mkdtempSync(join(tmpdir(), 'rodage-'))
  const two = mkdtempSync(join(tmpdir(), 'rodage-'))
  try {
    writeFileSync(join(one, 'a.spec.ts'), 'same\n')
    writeFileSync(join(two, 'a.spec.ts'), 'same\n')
    assert.equal(fingerprint(join(one, 'a.spec.ts')), fingerprint(join(two, 'a.spec.ts')))
    assert.match(fingerprint(join(one, 'a.spec.ts')), /^[0-9a-f]{64}$/)
  } finally {
    rmSync(one, { recursive: true, force: true })
    rmSync(two, { recursive: true, force: true })
  }
})

void test('a damaged line is skipped, never read as a pass', () => {
  const directory = mkdtempSync(join(tmpdir(), 'rodage-'))
  try {
    const record = historyFile(directory)
    const spec = join(directory, 'site.spec.ts')
    writeFileSync(spec, 'x\n')
    writeFileSync(record, '{ not json\n')
    assert.deepEqual(missingBreakIn(record, [spec]), [spec])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

// Tâche T, 9 December 2026: the stores the history replaces are imported once, nothing is lost.
void test('the old rodage.json and tested-<dépôt>.json are imported once into the history', () => {
  const directory = mkdtempSync(join(tmpdir(), 'rodage-'))
  try {
    const spec = join(directory, 'site.spec.ts')
    const flow = join(directory, 'vente-carte.yaml')
    writeFileSync(spec, 'x\n')
    writeFileSync(flow, '- tapOn: "Vendre"\n')
    writeFileSync(
      join(directory, 'rodage.json'),
      JSON.stringify({
        [fingerprint(spec)]: { file: spec, runs: 2, at: '2026-12-08T10:00:00.000Z' },
        [`app:ios:${appFingerprint(flow)}`]: {
          file: flow,
          runs: 2,
          at: '2026-12-08T11:00:00.000Z',
        },
        [`app:android:${appFingerprint(flow)}`]: {
          file: flow,
          runs: 1,
          at: '2026-12-08T11:00:00.000Z',
        },
      }),
    )
    writeFileSync(
      join(directory, 'tested-0123456789abcdef.json'),
      JSON.stringify([{ commit: 'b'.repeat(40) }, { commit: 'a'.repeat(40) }]),
    )
    const record = historyFile(directory)
    assert.deepEqual(missingBreakIn(record, [spec]), [])
    assert.deepEqual(
      missingAppBreakIn(record, [flow]).map((m) => `${m.platform}:${String(m.runs)}`),
      ['android:1'],
    )
    const suites = readEntries(record).filter((entry) => entry['kind'] === 'suite')
    assert.deepEqual(
      suites.map((entry) => [String(entry['depot']), String(entry['commit'])]),
      [
        ['0123456789abcdef', 'a'.repeat(40)],
        ['0123456789abcdef', 'b'.repeat(40)],
      ],
    )
    // Renamed, so a second read imports nothing again.
    readEntries(record)
    assert.equal(readEntries(record).length, 5)
    assert.equal(existsSync(join(directory, 'rodage.json')), false)
    assert.equal(existsSync(join(directory, 'rodage.json.importe')), true)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

void test('the journeys to break in: added or changed since main, committed or not', () => {
  const repo = repository()
  try {
    repo.commit('start', {
      'tests/e2e/old.spec.ts': 'old\n',
      'tests/e2e/kept.spec.ts': 'kept\n',
      'tests/e2e/support.ts': 'helpers\n',
    })
    repo.git('branch', '-M', 'main')
    repo.git('switch', '-q', '-c', 'claude/travail')
    repo.commit('change', { 'tests/e2e/old.spec.ts': 'changed\n', 'tests/e2e/new.spec.ts': 'n\n' })
    repo.write({ 'tests/e2e/wip.spec.ts': 'w\n', 'tests/unit.test.ts': 'not a journey\n' })
    repo.git('rm', '-q', 'tests/e2e/kept.spec.ts')
    assert.deepEqual(changedJourneys(repo.dir, 'main'), [
      'tests/e2e/new.spec.ts',
      'tests/e2e/old.spec.ts',
      'tests/e2e/wip.spec.ts',
    ])
  } finally {
    repo.cleanup()
  }
})

void test('an app journey: 2 passes in a row on each platform; a failure starts again from zero', () => {
  const directory = mkdtempSync(join(tmpdir(), 'rodage-app-'))
  try {
    const record = historyFile(directory)
    mkdirSync(join(directory, 'commun'))
    writeFileSync(join(directory, 'commun', 'ouvrir.yaml'), '- launchApp\n')
    const flow = join(directory, 'vente-carte.yaml')
    writeFileSync(flow, '- tapOn: "Vendre"\n')
    const missing = () =>
      missingAppBreakIn(record, [flow]).map((m) => `${m.platform}:${String(m.runs)}`)
    assert.deepEqual(missing(), ['ios:0', 'android:0'])
    recordAppRun(record, 'ios', [{ file: flow, passed: true }])
    recordAppRun(record, 'android', [{ file: flow, passed: true }])
    recordAppRun(record, 'android', [{ file: flow, passed: true }])
    assert.deepEqual(missing(), ['ios:1'], 'one pass on iOS is not enough')
    recordAppRun(record, 'ios', [{ file: flow, passed: false }])
    recordAppRun(record, 'ios', [{ file: flow, passed: true }])
    assert.deepEqual(missing(), ['ios:1'], 'a failure in between starts again')
    recordAppRun(record, 'ios', [{ file: flow, passed: true }])
    assert.deepEqual(missing(), [])
    // A shared subflow changed: the journey has to pass again, on both platforms.
    const before = appFingerprint(flow)
    writeFileSync(join(directory, 'commun', 'ouvrir.yaml'), '- launchApp\n- stopApp\n')
    assert.notEqual(appFingerprint(flow), before)
    assert.deepEqual(missing(), ['ios:0', 'android:0'])
    // Edited during a run: the pass is noted for the journey as it was played (its fingerprint at
    // the start), so the edited journey still has to pass.
    const played = appFingerprint(flow)
    writeFileSync(flow, '- tapOn: "Vendre"\n- back\n')
    recordAppRun(record, 'ios', [{ file: flow, passed: true, fingerprint: played }])
    recordAppRun(record, 'ios', [{ file: flow, passed: true, fingerprint: played }])
    assert.deepEqual(missing(), ['ios:0', 'android:0'])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

void test('the app journeys to break in: changed since main, or all of them when a subflow changed', () => {
  const repo = repository()
  try {
    repo.commit('start', {
      'mobile/e2e/config.yaml': 'flows: ["*"]\n',
      'mobile/e2e/commun/ouvrir.yaml': '- launchApp\n',
      'mobile/e2e/vente-carte.yaml': 'a\n',
      'mobile/e2e/collection.yaml': 'b\n',
    })
    repo.git('branch', '-M', 'main')
    repo.git('switch', '-q', '-c', 'claude/travail')
    repo.write({ 'mobile/e2e/collection.yaml': 'b2\n', 'mobile/e2e/config.yaml': 'changed\n' })
    assert.deepEqual(changedAppJourneys(repo.dir, 'main'), ['mobile/e2e/collection.yaml'])
    repo.write({ 'mobile/e2e/commun/ouvrir.yaml': '- launchApp\n- stopApp\n' })
    assert.deepEqual(changedAppJourneys(repo.dir, 'main'), [
      'mobile/e2e/collection.yaml',
      'mobile/e2e/vente-carte.yaml',
    ])
  } finally {
    repo.cleanup()
  }
})

void test('a site without a mobile app (no mobile/e2e): no app journey, and nothing said about it', () => {
  const repo = repository()
  const cache = mkdtempSync(join(tmpdir(), 'rodage-cache-'))
  try {
    repo.commit('start', { 'README.md': 'site\n' })
    repo.git('branch', '-M', 'main')
    repo.git('switch', '-q', '-c', 'claude/travail')
    repo.write({ 'src/page.ts': 'export {}\n' })
    assert.deepEqual(changedAppJourneys(repo.dir, 'main'), [])
    const run = spawnSync(process.execPath, [resolve('scripts/moteur.mjs'), 'rodage'], {
      cwd: repo.dir,
      encoding: 'utf8',
      env: { ...gitEnv(), TEST_SUITE_LOCK_DIR: cache },
    })
    assert.equal(run.status, 0, run.stderr)
    assert.doesNotMatch(`${run.stdout}${run.stderr}`, /app/i)
    assert.match(run.stdout, /aucun parcours du site nouveau ou modifié/)
  } finally {
    repo.cleanup()
    rmSync(cache, { recursive: true, force: true })
  }
})

// Décision du porteur du 9 décembre 2026 (tâche T) : le rodage de l'app ne bloque ni le pré-lot ni
// un lot ; il est signalé, avec la commande unique qui le fait, et exigé seulement par `--app` (le
// gros passage de nuit, la release).
void test('an app journey not broken in: said with its one command, required only with --app', () => {
  const repo = repository()
  const cache = mkdtempSync(join(tmpdir(), 'rodage-cache-'))
  try {
    repo.commit('start', {
      'mobile/e2e/vente-carte.yaml': 'a\n',
      'mobile/e2e/commun/ouvrir.yaml': '-\n',
    })
    repo.git('branch', '-M', 'main')
    repo.git('switch', '-q', '-c', 'claude/travail')
    repo.write({ 'mobile/e2e/vente-carte.yaml': 'a2\n' })
    const verify = (...args: string[]) =>
      spawnSync(process.execPath, [resolve('scripts/moteur.mjs'), 'rodage', ...args], {
        cwd: repo.dir,
        encoding: 'utf8',
        env: { ...gitEnv(), TEST_SUITE_LOCK_DIR: cache },
      })
    const said = verify()
    assert.equal(said.status, 0, said.stderr)
    assert.match(said.stdout, /mobile\/e2e\/vente-carte\.yaml sur android : 0 sur 2/)
    assert.match(said.stdout, /signalé, pas exigé/)
    assert.match(
      said.stdout,
      /pnpm test:e2e-app --platform les-deux --fois 2 --parcours vente-carte/,
    )
    const required = verify('--app')
    assert.equal(required.status, 1, required.stdout)
    assert.match(required.stderr, /Rodage de l'app manquant/)
  } finally {
    repo.cleanup()
    rmSync(cache, { recursive: true, force: true })
  }
})
