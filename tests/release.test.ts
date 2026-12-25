// pnpm release (scripts/release.mjs): the release branch of the day and its pull request.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import {
  auditRefusal,
  conductorLines,
  freezeRelease,
  lengthSaid,
  nextStep,
  recordStep,
  stepsRefusal,
  stepStatus,
  productionLines,
  releaseBody,
  releaseBranch,
  STALE_HOURS,
  workflowLines,
} from '../scripts/release.mjs'
import { parisDay } from '../scripts/qualite/outils.mjs'
import { recordTested, testedRecord } from '../scripts/moteur.mjs'
import { gitEnv } from './support/git-repository'

const script = resolve('scripts/release.mjs')

void test('one release branch per day, in Paris time, with a suffix for a second one', () => {
  // 23:30 UTC on 9 December is already 10 December in Paris.
  const late = new Date('2026-12-09T23:30:00Z')
  assert.equal(releaseBranch(late, []), 'release/2026-12-10')
  assert.equal(releaseBranch(late, ['release/2026-12-10']), 'release/2026-12-10-2')
  assert.equal(
    releaseBranch(late, ['release/2026-12-10', 'release/2026-12-10-2']),
    'release/2026-12-10-3',
  )
})

void test('the pull request lists the commits and says that merging deploys', () => {
  const body = releaseBody(['feat: vente partagée', 'fix: plafond'])
  assert.match(body, /^- feat: vente partagée$/m)
  assert.match(body, /^- fix: plafond$/m)
  assert.match(body, /Seule la fusion déploie/)
})

void test('without --pousser, the release is only shown: nothing is pushed', () => {
  const root = mkdtempSync(join(tmpdir(), 'release-'))
  try {
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: gitEnv(),
      })
    const origin = join(root, 'origin.git')
    const work = join(root, 'site')
    git(root, 'init', '-q', '--bare', '-b', 'main', origin)
    git(root, 'clone', '-q', origin, work)
    const commit = (message: string) =>
      git(
        work,
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@t.test',
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        message,
      )
    commit('premier')
    git(work, 'push', '-q', 'origin', 'main')
    commit('feat: vente partagée')
    commit('fix: plafond')
    const shown = spawnSync(process.execPath, [script], {
      cwd: work,
      encoding: 'utf8',
      env: gitEnv(),
    })
    assert.equal(shown.status, 0, shown.stderr)
    assert.match(shown.stdout, /^release\/\d{4}-\d{2}-\d{2} : 2 commits depuis origin\/main/m)
    assert.match(shown.stdout, /^ {2}fix: plafond$/m)
    assert.match(shown.stdout, /Rien n’est poussé/)
    assert.equal(git(work, 'ls-remote', '--heads', 'origin', 'release/*'), '')
    // With --pousser: the branch pushed (to a local origin here), the pull request opened (gh).
    const bin = join(root, 'bin')
    mkdirSync(bin)
    writeFileSync(
      join(bin, 'gh'),
      '#!/bin/sh\necho "$@" > "$(dirname "$0")/gh-args"\necho https://github.com/x/y/pull/7\n',
    )
    chmodSync(join(bin, 'gh'), 0o755)
    const pushed = spawnSync(process.execPath, [script, '--pousser'], {
      cwd: work,
      encoding: 'utf8',
      env: { ...gitEnv(), PATH: `${bin}:${process.env['PATH'] ?? ''}` },
    })
    assert.equal(pushed.status, 0, pushed.stderr)
    assert.match(pushed.stdout, /Pull request : https:\/\/github\.com\/x\/y\/pull\/7/)
    assert.match(git(work, 'ls-remote', '--heads', 'origin', 'release/*'), /refs\/heads\/release\//)
    assert.match(
      readFileSync(join(bin, 'gh-args'), 'utf8'),
      /^pr create --base main --head release\//,
    )
    // A local main that misses what origin/main has: refused.
    const other = join(root, 'autre')
    git(root, 'clone', '-q', origin, other)
    git(
      other,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t.test',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'ailleurs',
    )
    git(other, 'push', '-q', 'origin', 'main')
    const behind = spawnSync(process.execPath, [script], {
      cwd: work,
      encoding: 'utf8',
      env: gitEnv(),
    })
    assert.equal(behind.status, 1)
    assert.match(behind.stderr, /ne contient pas origin\/main/)
    git(work, 'pull', '-q', '--no-rebase', '--no-edit', 'origin', 'main')
    // Nothing new: refused.
    git(work, 'push', '-q', 'origin', 'main')
    const empty = spawnSync(process.execPath, [script], {
      cwd: work,
      encoding: 'utf8',
      env: gitEnv(),
    })
    assert.equal(empty.status, 1)
    assert.match(empty.stderr, /Rien de nouveau/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

// Repasse des outils, morceau 2 (14 December 2026): the proof is the registry, never a report
// committed on top of the commit that leaves (13 December: « 33 fichiers ont changé », all again).
void test('the audits are required only by a site that asks: a green result for each step, on the commit that leaves', () => {
  const planned = [
    { nom: 'Secrets', key: 'k1' },
    { nom: 'Semgrep', key: 'k2' },
    { nom: 'Sauté', key: null },
  ]
  const green = (key: string) => ({ kind: 'controle', empreinte: key, ok: true })
  assert.equal(auditRefusal({ required: false, planned, entries: [] }), null)
  assert.equal(auditRefusal({ required: true, planned, entries: [green('k1'), green('k2')] }), null)
  const refused = auditRefusal({
    required: true,
    planned,
    entries: [
      green('k1'),
      { kind: 'controle', empreinte: 'k2', ok: false },
      // Another kind of line with the same key never counts.
      { kind: 'suite', empreinte: 'k2', ok: true },
    ],
  })
  assert.match(refused ?? '', /pas de vert pour le commit qui part : Semgrep \(rouge\)\./)
  assert.match(refused ?? '', /Lancer `pnpm audits --avec tout` sur ce commit/)
  assert.doesNotMatch(refused ?? '', /Sauté/)
})

void test('the watched workflows: a failure, or a scheduled workflow that no longer runs, is shown before the release', () => {
  const now = new Date('2026-12-08T12:00:00Z')
  const run = (conclusion: string, createdAt: string, event = 'push') => ({
    conclusion,
    status: 'completed',
    createdAt,
    databaseId: 7,
    event,
  })
  const lines = workflowLines(
    [
      { workflow: 'ci.yml', run: run('success', '2026-12-08T10:00:00Z') },
      { workflow: 'backup.yml', run: run('failure', '2026-12-06T08:50:27Z', 'schedule') },
      { workflow: 'deploy.yml', run: null },
      // A weekly release deploys once a week, a monitor runs by hand: old, never late.
      { workflow: 'deploy.yml', run: run('success', '2026-12-01T10:00:00Z') },
      { workflow: 'monitor.yml', run: run('success', '2026-11-20T10:00:00Z', 'workflow_dispatch') },
      { workflow: 'nightly.yml', run: run('success', '2026-12-05T02:00:00Z', 'schedule') },
    ],
    now,
  )
  assert.equal(lines[0], '✓ ci.yml : success le 2026-12-08 10:00 UTC')
  assert.equal(
    lines[1],
    '✗ backup.yml : failure le 2026-12-06 08:50 UTC ; plus rien depuis 2 j (gh run view 7 --log)',
  )
  assert.equal(lines[2], '? deploy.yml : aucun passage trouvé')
  assert.equal(lines[3], '✓ deploy.yml : success le 2026-12-01 10:00 UTC')
  assert.equal(lines[4], '✓ monitor.yml : success le 2026-11-20 10:00 UTC')
  assert.equal(
    lines[5],
    '✗ nightly.yml : success le 2026-12-05 02:00 UTC ; plus rien depuis 3 j (gh run view 7 --log)',
  )
  // A day without a run of a scheduled workflow is a stop, never a gap.
  assert.equal(STALE_HOURS, 24)
})

void test('the production checked before the release: health with its database, then the pages', () => {
  const lines = productionLines('example.test', [
    { path: '/api/health', status: 200, body: '{"status":"ok","database":"connected"}' },
    { path: '/fr', status: 200, body: '<html>' },
    { path: '/en', status: 502, body: 'Bad Gateway' },
  ])
  assert.deepEqual(lines, [
    '✓ https://example.test/api/health : 200',
    '✓ https://example.test/fr : 200',
    '✗ https://example.test/en : 502',
  ])
  assert.equal(
    productionLines('example.test', [
      { path: '/api/health', status: 200, body: '{"status":"ok","database":"unreachable"}' },
    ])[0],
    '✗ https://example.test/api/health : 200, base non connectée ({"status":"ok","database":"unreachable"})',
  )
  assert.equal(
    productionLines('example.test', [{ path: '/api/health', status: 503, body: '' }])[0],
    '✗ https://example.test/api/health : 503',
  )
  assert.equal(
    productionLines('example.test', [{ path: '/fr', status: null, body: '' }])[0],
    '✗ https://example.test/fr : aucune réponse',
  )
})

void test('a site that requires the audits: --pousser refuses without their greens and says what to run', () => {
  const root = mkdtempSync(join(tmpdir(), 'release-audits-'))
  try {
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: gitEnv(),
      })
    const origin = join(root, 'origin.git')
    const work = join(root, 'site')
    git(root, 'init', '-q', '--bare', '-b', 'main', origin)
    git(root, 'clone', '-q', origin, work)
    const commit = (message: string) =>
      git(
        work,
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@t.test',
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        message,
      )
    commit('premier')
    git(work, 'push', '-q', 'origin', 'main')
    writeFileSync(
      join(work, 'audits.site.json'),
      JSON.stringify({ release: { exigerAudits: true } }),
    )
    git(work, 'add', 'audits.site.json')
    commit('feat: rapport exigé')
    const refused = spawnSync(process.execPath, [script, '--pousser'], {
      cwd: work,
      encoding: 'utf8',
      // The registry of this test alone, never the machine's.
      env: { ...gitEnv(), TEST_SUITE_LOCK_DIR: join(root, 'resultats') },
    })
    assert.equal(refused.status, 1)
    assert.match(
      refused.stderr,
      /Rien n’est poussé\. Les audits n’ont pas de vert pour le commit qui part : Secrets/,
    )
    assert.match(refused.stderr, /Lancer `pnpm audits --avec tout` sur ce commit/)
    assert.equal(git(work, 'ls-remote', '--heads', 'origin', 'release/*'), '')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('a site that asks: the full suite first, then the audits report alone may be committed on top', () => {
  // First release, 8 December 2026: the report is committed after the suite and the audits, and
  // that commit was refused as untested, which cost a full run more.
  const root = mkdtempSync(join(tmpdir(), 'release-suite-'))
  try {
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: gitEnv(),
      })
    const origin = join(root, 'origin.git')
    const work = join(root, 'site')
    git(root, 'init', '-q', '--bare', '-b', 'main', origin)
    git(root, 'clone', '-q', origin, work)
    const commit = (message: string, files: Record<string, string>) => {
      for (const [file, content] of Object.entries(files)) {
        mkdirSync(join(work, file, '..'), { recursive: true })
        writeFileSync(join(work, file), content)
      }
      git(work, 'add', '-A')
      git(work, 'commit', '-q', '-m', message)
    }
    commit('premier', { 'README.md': 'site\n' })
    git(work, 'push', '-q', 'origin', 'main')
    commit('feat: la release exige la suite', {
      'audits.site.json': JSON.stringify({ release: { exigerSuite: true } }),
    })
    const bin = join(root, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho https://github.com/x/y/pull/8\n')
    chmodSync(join(bin, 'gh'), 0o755)
    // The record of tested commits lives here for this test, not in the machine's cache.
    const cache = join(root, 'cache')
    const push = () =>
      spawnSync(process.execPath, [script, '--pousser'], {
        cwd: work,
        encoding: 'utf8',
        env: {
          ...gitEnv(),
          PATH: `${bin}:${process.env['PATH'] ?? ''}`,
          TEST_SUITE_LOCK_DIR: cache,
        },
      })
    const pushed = () => git(work, 'ls-remote', '--heads', 'origin', 'release/*')
    // Refused while the full suite has not passed on this very commit.
    const untested = push()
    assert.equal(untested.status, 1)
    assert.match(
      untested.stderr,
      /Rien n’est poussé\. La suite complète n’a pas réussi sur [0-9a-f]{7}\. Lancer `pnpm test --complet`/,
    )
    const tested = git(work, 'rev-parse', 'HEAD').trim()
    recordTested(testedRecord(work, cache), tested)
    // A file not committed: refused.
    writeFileSync(join(work, 'brouillon.txt'), 'pas encore committé')
    assert.match(push().stderr, /fichiers sont modifiés ou non suivis/)
    rmSync(join(work, 'brouillon.txt'))
    // The day's report and another file on top of the tested commit: refused, the file named.
    const day = parisDay(new Date())
    const report = {
      [`docs/audits/outils/${day}.md`]: '# Audits\n',
      [`docs/audits/outils/${day}.json`]: `{ "date": "${day}", "commit": "${tested}" }\n`,
    }
    commit('docs(audits): rapport du jour, et un correctif', { ...report, 'src/a.ts': 'x\n' })
    const mixed = push()
    assert.equal(mixed.status, 1)
    assert.match(
      mixed.stderr,
      new RegExp(
        `Depuis ${tested.slice(0, 7)}, vérifié en entier, 1 fichier\\(s\\) autres que le rapport du jour ont changé \\(src/a\\.ts\\)`,
      ),
    )
    assert.equal(pushed(), '', 'nothing pushed')
    // The day's report alone on top of the tested commit: it leaves.
    git(work, 'reset', '-q', '--hard', tested)
    commit('docs(audits): rapport du jour', report)
    const alone = push()
    assert.equal(alone.status, 0, alone.stderr)
    assert.match(alone.stdout, /Pull request : https:\/\/github\.com\/x\/y\/pull\/8/)
    assert.match(pushed(), /refs\/heads\/release\//)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('a site that asks: a commit a targeted run covers is refused, its full run lets it leave', () => {
  // Règle du porteur, 10 December 2026 (skill release-et-push): before a release's CI, the full
  // suite, nothing skipped. A targeted run is enough for `pnpm test`, never for the release.
  const root = mkdtempSync(join(tmpdir(), 'release-cible-'))
  try {
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: gitEnv(),
      })
    const origin = join(root, 'origin.git')
    const work = join(root, 'site')
    git(root, 'init', '-q', '--bare', '-b', 'main', origin)
    git(root, 'clone', '-q', origin, work)
    const commit = (message: string, files: Record<string, string>) => {
      for (const [file, content] of Object.entries(files)) {
        mkdirSync(join(work, file, '..'), { recursive: true })
        writeFileSync(join(work, file), content)
      }
      git(work, 'add', '-A')
      git(work, 'commit', '-q', '-m', message)
      return git(work, 'rev-parse', 'HEAD').trim()
    }
    commit('premier', { 'README.md': 'site\n', 'package.json': '{ "name": "site" }\n' })
    git(work, 'push', '-q', 'origin', 'main')
    const full = commit('feat: la release exige la suite', {
      'audits.site.json': JSON.stringify({ release: { exigerSuite: true } }),
    })
    const bin = join(root, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho https://github.com/x/y/pull/9\n')
    chmodSync(join(bin, 'gh'), 0o755)
    const cache = join(root, 'cache')
    const record = testedRecord(work, cache)
    recordTested(record, full)
    const push = () =>
      spawnSync(process.execPath, [script, '--pousser'], {
        cwd: work,
        encoding: 'utf8',
        env: {
          ...gitEnv(),
          PATH: `${bin}:${process.env['PATH'] ?? ''}`,
          TEST_SUITE_LOCK_DIR: cache,
        },
      })
    // A CI setting, with the static group that covers it: refused, a partial suite.
    const ci = commit('ci: un délai', { '.github/workflows/ci.yml': 'name: CI\n' })
    recordTested(record, ci, new Date(), { base: full, groups: ['static'] })
    const partial = push()
    assert.equal(partial.status, 1)
    assert.match(partial.stderr, /suite partielle .* Lancer `pnpm test --complet`/)
    // The full suite on that very commit: it leaves.
    recordTested(record, ci)
    const pushed = push()
    assert.equal(pushed.status, 0, pushed.stderr)
    assert.match(pushed.stdout, /Pull request : https:\/\/github\.com\/x\/y\/pull\/9/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('a run that --au-bout let go on past a red stage is never recorded for a release', () => {
  const runner = readFileSync('tests/run.mjs', 'utf8')
  const failed = runner.indexOf('if (failures.length) {')
  const passed = runner.indexOf('} else {', failed)
  const recorded = runner.indexOf('recordTested(', passed)
  const caught = runner.indexOf('} catch (error) {', passed)
  assert.ok(failed > 0 && passed > failed, 'the failures of --au-bout are checked first')
  assert.ok(recorded > passed && recorded < caught, 'only the branch without failures records')
  assert.equal(runner.split('recordTested(').length, 2, 'recorded in one place only')
  assert.match(runner, /!process\.env\.CI && suiteRequired\(\)/, 'only for a site that asks')
})

// ---------------------------------------------------------------- the conductor (repasse des outils, morceau 5)

const outils = { nom: 'outils', commande: 'pnpm audits --avec tout', preuve: 'audits' as const }
const relectures = { nom: 'relectures', main: true, entrees: ['src/', 'mobile/'] }
const suiteComplete = {
  nom: 'suite complète',
  commande: 'pnpm test --complet',
  preuve: 'suite' as const,
  reserver: 'pnpm machine demander --release --tests',
}
const parcoursIos = {
  nom: 'parcours iOS',
  commande: 'pnpm test:e2e-app --platform ios',
  entrees: ['mobile/'],
  reserver: 'pnpm machine demander --release --tests --ios',
}
const plan = [outils, relectures, suiteComplete, parcoursIos]
const MINUTE = 60_000
const morning = Date.parse('2026-12-20T07:00:00Z')
const frozen = (commit = 'a'.repeat(40)) =>
  freezeRelease(null, plan, {
    commit,
    day: '2026-12-20',
    branch: 'release/2026-12-20',
    now: morning,
    changed: [],
  })

void test('the conductor freezes the commit in the morning and says each step, the time spent and what is left', () => {
  let state = frozen()
  state = recordStep(state, {
    nom: 'relectures',
    ok: true,
    debut: morning,
    fin: morning + 20 * MINUTE,
  })
  state = { ...state, durees: { ...state.durees, 'parcours iOS': 30 * MINUTE } }
  const proofs = { audits: null, suite: 'pas de suite complète sur ce commit' }
  const lines = conductorLines(plan, state, proofs, morning + 65 * MINUTE)
  assert.equal(lines[0], 'release/2026-12-20 : commit aaaaaaa, figé il y a 1 h 05')
  assert.deepEqual(lines.slice(1, 5), [
    '  ✓ outils',
    '  ✓ relectures (20 min)',
    '  · suite complète : pas de suite complète sur ce commit',
    '  · parcours iOS (~30 min)',
  ])
  assert.equal(lines[5], 'Reste : 2 étapes, ~30 min et 1 jamais mesurée.')
  assert.equal(lines[6], 'Ensuite : pnpm release --suivante (suite complète)')
  assert.equal(nextStep(plan, state, proofs)?.nom, 'suite complète')
})

void test('a step proved in the registry is read there, never from its command: a red run plays again', () => {
  let state = frozen()
  state = recordStep(state, { nom: 'outils', ok: true, debut: 0, fin: 1 })
  // Its command passed, but the registry has no green for this commit: still to do.
  assert.equal(stepStatus(outils, state, { audits: 'pas de vert' }), 'a-faire')
  state = recordStep(state, { nom: 'outils', ok: false, debut: 0, fin: 1 })
  assert.equal(stepStatus(outils, state, { audits: 'pas de vert' }), 'rouge')
  assert.equal(stepStatus(outils, state, { audits: null }), 'fait')
  assert.equal(nextStep(plan, state, { audits: 'pas de vert' })?.nom, 'outils')
})

void test('a fix moves the frozen commit: a step whose inputs did not change is kept, the others play again', () => {
  let state = frozen()
  for (const nom of ['relectures', 'parcours iOS'])
    state = recordStep(state, { nom, ok: true, debut: morning, fin: morning + 10 * MINUTE })
  const fixed = 'b'.repeat(40)
  const moved = freezeRelease(state, plan, {
    commit: fixed,
    day: '2026-12-20',
    branch: 'release/2026-12-20',
    now: morning + 3 * 60 * MINUTE,
    changed: ['src/modules/sales/server.ts'],
  })
  assert.equal(moved.commit, fixed)
  assert.equal(moved.figements.length, 2)
  assert.equal(moved.figeA, morning)
  // The reviews read src/: played again; the iOS journeys read only mobile/: kept for the new commit.
  assert.equal(stepStatus(relectures, moved, {}), 'a-faire')
  // A step of the morning (`garder`) is never played again that day.
  const kept = freezeRelease(state, [{ ...relectures, garder: true }, parcoursIos], {
    commit: fixed,
    day: '2026-12-20',
    branch: 'release/2026-12-20',
    now: morning,
    changed: ['src/modules/sales/server.ts'],
  })
  assert.equal(stepStatus(relectures, kept, {}), 'fait')
  assert.equal(stepStatus(parcoursIos, moved, {}), 'fait')
  // The old state is left as it was.
  assert.equal(state.etapes['parcours iOS']?.commit, 'a'.repeat(40))
  assert.match(conductorLines(plan, moved, {}, morning)[0] ?? '', /1 fois avancé depuis/)
})

void test('a new day starts a new release and keeps the steps’ lengths for the estimates', () => {
  const state = recordStep(frozen(), { nom: 'parcours iOS', ok: true, debut: 0, fin: 28 * MINUTE })
  const next = freezeRelease(state, plan, {
    commit: 'c'.repeat(40),
    day: '2026-12-27',
    branch: 'release/2026-12-27',
    now: morning,
    changed: [],
  })
  assert.deepEqual(next.etapes, {})
  assert.equal(next.durees['parcours iOS'], 28 * MINUTE)
  assert.equal(next.branche, 'release/2026-12-27')
})

void test('the frozen commit leaves only once every step is done for it', () => {
  let state = frozen()
  const proofs = { audits: null, suite: null }
  assert.equal(
    stepsRefusal(plan, state, proofs),
    'Étapes pas faites pour le commit figé aaaaaaa : relectures, parcours iOS. pnpm release dit la suivante.',
  )
  for (const nom of ['relectures', 'parcours iOS'])
    state = recordStep(state, { nom, ok: true, debut: 0, fin: 1 })
  assert.equal(stepsRefusal(plan, state, proofs), null)
  assert.match(conductorLines(plan, state, proofs, morning).at(-1) ?? '', /Tout est fait/)
  assert.equal(lengthSaid(125 * MINUTE), '2 h 05')
})

void test('a step done by hand says how to note it', () => {
  const state = frozen()
  const lines = conductorLines(plan, state, { audits: null }, morning)
  assert.equal(
    lines.at(-1),
    'Ensuite, à la main : relectures, puis pnpm release --fait "relectures"',
  )
})

void test('without steps, pnpm release refuses the conductor’s commands and stays as before', () => {
  const folder = mkdtempSync(join(tmpdir(), 'release-sans-etapes-'))
  try {
    const result = spawnSync(process.execPath, [script, '--figer'], {
      cwd: folder,
      encoding: 'utf8',
    })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Pas d’étapes de release pour ce site/)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
