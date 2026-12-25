// scripts/moteur.mjs (part 2, was tested-commits.mjs): `pnpm release --pousser` only pushes a commit the full suite passed on.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  KEPT,
  TARGET_MAX_FILES,
  groupStates,
  diffIn,
  pushRefusal,
  readTested,
  recordGroups,
  recordTested,
  alreadyTested,
  runCounts,
  suiteRequired,
  targetFor,
  targetedGroups,
  testedRecord,
} from '../scripts/moteur.mjs'
import { repository } from './support/git-repository'

const sha = (digit: string) => digit.repeat(40)
const clean = { head: sha('a'), clean: true }

void test('only a full run, on one commit, with a clean tree, counts for a release', () => {
  const run = { requested: undefined, shard: undefined, before: clean, after: clean }
  assert.equal(runCounts(run), true)
  assert.equal(runCounts({ ...run, requested: 'static' }), false, 'a group only')
  assert.equal(runCounts({ ...run, shard: '1/3' }), false, 'a part of the browser tests')
  assert.equal(runCounts({ ...run, before: { ...clean, clean: false } }), false, 'changes at start')
  assert.equal(
    runCounts({ ...run, after: { ...clean, clean: false } }),
    false,
    'changes at the end',
  )
  assert.equal(runCounts({ ...run, after: { ...clean, head: sha('b') } }), false, 'a new commit')
})

void test('the push is refused off the tested commit, with changes, or before the full suite', () => {
  const state = { from: sha('a'), head: sha('a'), clean: true, tested: [sha('a')] }
  assert.equal(pushRefusal(state), null)
  assert.match(String(pushRefusal({ ...state, head: sha('b') })), /n’est pas celui du dossier/)
  assert.match(String(pushRefusal({ ...state, clean: false })), /modifiés ou non suivis/)
  assert.match(
    String(pushRefusal({ ...state, tested: [sha('b')] })),
    /suite complète n’a pas réussi/,
  )
  for (const refusal of [
    { ...state, tested: [] },
    { ...state, clean: false },
  ])
    assert.match(String(pushRefusal(refusal)), /`pnpm test --complet`/, 'the command to run')
})

void test('the day’s audits report alone on top of a tested commit may leave, nothing else', () => {
  // First release, 8 December 2026: suite, then audits, then the report's commit, then the push.
  const allowed = ['docs/audits/outils/2026-12-15.md', 'docs/audits/outils/2026-12-15.json']
  const diffs: Record<string, string[] | null> = {
    [sha('b')]: [...allowed],
    [sha('c')]: [...allowed, 'src/a.ts'],
    [sha('d')]: null,
  }
  const state = {
    from: sha('a'),
    head: sha('a'),
    clean: true,
    allowed,
    changedSince: (commit: string) => diffs[commit] ?? null,
  }
  assert.equal(pushRefusal({ ...state, tested: [sha('b')] }), null, 'the report alone')
  assert.equal(
    pushRefusal({ ...state, tested: [sha('c'), sha('b')] }),
    null,
    'any tested commit will do',
  )
  assert.match(
    String(pushRefusal({ ...state, tested: [sha('c')] })),
    /suite complète n’a pas réussi sur aaaaaaa\. Depuis ccccccc, vérifié en entier, 1 fichier\(s\) autres que le rapport du jour ont changé \(src\/a\.ts\)\. Lancer `pnpm test --complet`/,
  )
  assert.match(
    String(pushRefusal({ ...state, tested: [sha('d')] })),
    /n’a pas réussi sur aaaaaaa\. Lancer/,
  )
  // Without the day's report files, a tested commit is needed as before.
  assert.match(String(pushRefusal({ ...state, allowed: [], tested: [sha('b')] })), /n’a pas réussi/)
  // Still the folder's commit, with nothing changed.
  assert.match(String(pushRefusal({ ...state, clean: false, tested: [sha('b')] })), /modifiés/)
})

void test('only a site that asks records its full runs and requires one for the release', () => {
  const folder = mkdtempSync(join(tmpdir(), 'reglages-'))
  try {
    assert.equal(suiteRequired(folder), false, 'no settings')
    writeFileSync(
      join(folder, 'audits.site.json'),
      JSON.stringify({ release: { exigerAudits: true } }),
    )
    assert.equal(suiteRequired(folder), false, 'other settings only')
    writeFileSync(
      join(folder, 'audits.site.json'),
      JSON.stringify({ release: { exigerSuite: true } }),
    )
    assert.equal(suiteRequired(folder), true)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

void test('the tested commits: newest first, once each, the last ones only, shared by worktrees', () => {
  const repo = repository()
  const cache = mkdtempSync(join(tmpdir(), 'tested-'))
  try {
    repo.commit('premier')
    const file = testedRecord(repo.dir, cache)
    assert.deepEqual(readTested(file), [])
    recordTested(file, sha('a'), new Date('2026-12-03T10:00:00Z'))
    recordTested(file, sha('b'), new Date('2026-12-03T11:00:00Z'))
    recordTested(file, sha('a'), new Date('2026-12-03T12:00:00Z'))
    assert.deepEqual(
      readTested(file).map((entry) => entry.commit),
      [sha('a'), sha('b')],
    )
    for (let index = 0; index < KEPT + 5; index++)
      recordTested(file, index.toString(16).padStart(40, '0'))
    assert.equal(readTested(file).length, KEPT)
    // Another worktree of the same repository reads the same record.
    const other = join(cache, 'autre')
    repo.git('worktree', 'add', '-q', '--detach', other)
    assert.deepEqual(testedRecord(other, cache), file)
    // The machine's one place of results (scripts/instables.mjs), beside the test lock.
    assert.equal(file.file, join(cache, 'historique-tests.jsonl'))
    // A damaged record counts as none.
    writeFileSync(file.file, 'pas du JSON')
    assert.deepEqual(readTested(file), [])
  } finally {
    repo.cleanup()
    rmSync(cache, { recursive: true, force: true })
  }
})

// A targeted run (first release, 8 December 2026: five full runs of 25 minutes, one for a single
// line of the CI): only what the files changed since a fully tested commit touch.
void test('a targeted run replays the groups its files touch, chosen as in CI', () => {
  const expected: [string, string[], string[]][] = [
    ['a documentation commit', ['docs/notes.md', 'TESTING.md'], ['static']],
    ['a CI setting', ['.github/workflows/ci.yml'], ['static']],
    ['the day’s audits report', ['docs/audits/outils/2026-12-15.json'], ['static']],
    ['a script of the repository', ['scripts/release.mjs'], ['static', 'database', 'web']],
    [
      'a file of the sales module',
      ['src/modules/orders/domain/order.ts'],
      ['static', 'database', 'web', 'browser'],
    ],
    [
      'a page of the sales module: its look, so Lighthouse too',
      ['src/modules/orders/ui/cart.tsx'],
      ['static', 'database', 'web', 'browser', 'performance'],
    ],
    [
      'a style sheet',
      ['src/app/globals.css'],
      ['static', 'database', 'web', 'browser', 'performance'],
    ],
    ['the app alone (its checks are static)', ['mobile/src/app/index.tsx'], ['static']],
    ['the same tree', [], []],
  ]
  for (const [what, files, groups] of expected)
    assert.deepEqual(targetedGroups(files), groups, what)
})

void test('the targeted run starts from the nearest fully tested commit; too far, the full suite', () => {
  const diffs: Record<string, string[] | null> = {
    [`${sha('b')}..${sha('a')}`]: ['src/a.ts', 'src/b.ts'],
    [`${sha('c')}..${sha('a')}`]: ['docs/notes.md'],
    [`${sha('d')}..${sha('a')}`]: null,
  }
  const diff = (from: string, to: string) => diffs[`${from}..${to}`] ?? null
  // A targeted record does not count as a start.
  const tested = [{ commit: sha('c') }, { commit: sha('e'), base: sha('c'), groups: [] }, sha('b')]
  assert.deepEqual(targetFor({ head: sha('a'), tested, diff }).target, {
    base: sha('c'),
    files: ['docs/notes.md'],
    groups: ['static'],
  })
  assert.match(targetFor({ head: sha('a'), tested: [], diff }).reason, /aucun commit vérifié/)
  assert.match(
    targetFor({ head: sha('a'), tested: [sha('d')], diff }).reason,
    /aucun commit vérifié en entier connu de git/,
  )
  assert.match(
    targetFor({ head: sha('c'), tested, diff }).reason,
    /ccccccc est déjà vérifié en entier/,
    'asked again on a fully tested commit: everything runs',
  )
  // A commit too big falls back on the full suite.
  const many = Array.from({ length: TARGET_MAX_FILES + 1 }, (_, i) => `src/f${String(i)}.ts`)
  const far = targetFor({ head: sha('a'), tested: [sha('b')], diff: () => many })
  assert.equal(far.target, null)
  assert.match(far.reason, new RegExp(`${String(TARGET_MAX_FILES + 1)} fichiers ont changé`))
  assert.notEqual(
    targetFor({ head: sha('a'), tested: [sha('b')], diff: () => many.slice(1) }).target,
    null,
    'exactly the limit is still targeted',
  )
})

// Règle du porteur, 10 December 2026 (skill release-et-push): before a release's CI, the full
// suite, nothing skipped. A targeted run is enough for `pnpm test`, never for the release.
void test('the release refuses a commit only a targeted run covers: the full suite, nothing skipped', () => {
  const files: Record<string, string[]> = {
    [`${sha('b')}..${sha('a')}`]: ['src/modules/orders/domain/order.ts'],
    [`${sha('a')}..${sha('f')}`]: ['docs/audits/outils/2026-12-15.md'],
    [`${sha('b')}..${sha('f')}`]: [
      'src/modules/orders/domain/order.ts',
      'docs/audits/outils/2026-12-15.md',
    ],
  }
  const diff = (from: string, to: string) => files[`${from}..${to}`] ?? null
  const ran = { commit: sha('a'), base: sha('b'), groups: ['static', 'database', 'web', 'browser'] }
  const state = { from: sha('a'), head: sha('a'), clean: true, diff }
  // Covered for `pnpm test` (nothing to run again), refused for the release.
  assert.equal(alreadyTested({ head: sha('a'), tested: [sha('b'), ran], diff }), true)
  assert.match(
    String(pushRefusal({ ...state, tested: [sha('b'), ran] })),
    /La suite complète n’a pas réussi sur aaaaaaa\. Il n’a qu’une suite partielle .* Lancer `pnpm test --complet`/,
  )
  // The day's report on top of the targeted commit: refused too.
  assert.match(
    String(
      pushRefusal({
        ...state,
        from: sha('f'),
        head: sha('f'),
        tested: [sha('b'), ran],
        allowed: ['docs/audits/outils/2026-12-15.md'],
      }),
    ),
    /n’a pas réussi sur fffffff/,
  )
  // Once the full suite passed on it: it leaves, and so does the report on top of it.
  assert.equal(pushRefusal({ ...state, tested: [sha('b'), ran, sha('a')] }), null)
  assert.equal(
    pushRefusal({
      ...state,
      from: sha('f'),
      head: sha('f'),
      tested: [sha('a')],
      allowed: ['docs/audits/outils/2026-12-15.md'],
    }),
    null,
  )
})

void test('a targeted record never replaces the full run of the same commit', () => {
  const cache = mkdtempSync(join(tmpdir(), 'tested-'))
  try {
    const file = { file: join(cache, 'historique-tests.jsonl'), depot: '0123456789abcdef' }
    recordTested(file, sha('a'))
    recordTested(file, sha('a'), new Date(), { base: sha('b'), groups: ['static'] })
    assert.deepEqual(
      readTested(file).map(({ commit, base }) => ({ commit, base })),
      [{ commit: sha('a'), base: undefined }],
    )
    recordTested(file, sha('c'), new Date('2026-12-08T10:00:00Z'), {
      base: sha('a'),
      groups: ['static'],
    })
    assert.deepEqual(readTested(file)[0], {
      commit: sha('c'),
      at: '2026-12-08T10:00:00.000Z',
      base: sha('a'),
      groups: ['static'],
    })
    // Then a full run of that commit takes its place.
    recordTested(file, sha('c'))
    assert.equal(readTested(file)[0]?.base, undefined)
  } finally {
    rmSync(cache, { recursive: true, force: true })
  }
})

void test('the files between two commits, from git', () => {
  const repo = repository()
  try {
    repo.commit('premier', { 'a.txt': '1\n' })
    const first = repo.git('rev-parse', 'HEAD').trim()
    repo.commit('second', { 'docs/b.md': '2\n' })
    const second = repo.git('rev-parse', 'HEAD').trim()
    assert.deepEqual(diffIn(repo.dir)(first, second), ['docs/b.md'])
    assert.equal(diffIn(repo.dir)(sha('9'), second), null)
  } finally {
    repo.cleanup()
  }
})

void test('the runner chooses a targeted run before the gate, and names it by its groups there', () => {
  // A static run asks for a small place, not the heavy one of a full suite.
  const runner = readFileSync('tests/run.mjs', 'utf8')
  const chosen = runner.indexOf('targetFor({')
  // The suite's own request, the last one (the node tests' mode asks before, for its files only).
  const gate = runner.lastIndexOf('await acquireTestLock(')
  assert.ok(chosen > 0 && chosen < gate, 'chosen before waiting at the gate')
  assert.match(runner, /`pnpm test --group=\$\{target\.groups\.join\(','\)\}/)
  assert.match(runner, /!ownArgs\.includes\('--complet'\)/, '--complet runs everything')
  assert.match(runner, /recordTested\(testedRecord\('\.'\), endState\.head, new Date\(\), target\)/)
})

// Tâche T, décision du porteur du 9 décembre 2026 : un contrôle déjà vert sur le même code n'est
// pas rejoué, sur le Mac, lot et release compris (sauf `pnpm test --complet` et la CI).
void test('a suite with a red group, gone to its end: only the red group and what the fix touches', () => {
  // On commit b: static, database and web green, browser red (the run went to its end, --au-bout).
  const tested = [{ commit: sha('b'), groups: ['static', 'database', 'web', 'performance'] }]
  // The fix, in a journey of the browser: the browser group again, and the static one (it reads the
  // journey: types, lint); never the database nor the web.
  const fix = (from: string, to: string) =>
    `${from}..${to}` === `${sha('b')}..${sha('a')}` ? ['tests/e2e/vente.spec.ts'] : null
  const target = targetFor({ head: sha('a'), tested, diff: fix }).target
  assert.deepEqual(target?.groups, ['static', 'browser'])
  // The fix in the sales module: every group it touches, browser included.
  const deeper = () => ['src/modules/orders/domain/order.ts']
  assert.deepEqual(targetFor({ head: sha('a'), tested, diff: deeper }).target?.groups, [
    'static',
    'database',
    'web',
    'browser',
  ])
})

void test('each group from the nearest commit it passed on', () => {
  const tested = [{ commit: sha('c'), groups: ['browser'] }, sha('b')]
  const files: Record<string, string[]> = {
    [`${sha('b')}..${sha('a')}`]: ['docs/notes.md', 'tests/e2e/vente.spec.ts'],
    [`${sha('c')}..${sha('a')}`]: ['docs/notes.md'],
  }
  const diff = (from: string, to: string) => files[`${from}..${to}`] ?? null
  const states = groupStates({ head: sha('a'), tested, diff })
  assert.deepEqual(
    states.map(({ group, base, runs }) => [group, base, runs]),
    [
      ['static', sha('b'), true],
      ['database', sha('b'), false],
      ['web', sha('b'), false],
      ['browser', sha('c'), false],
      ['performance', sha('b'), false],
    ],
  )
  assert.deepEqual(targetFor({ head: sha('a'), tested, diff }).target, {
    base: sha('c'),
    files: ['docs/notes.md'],
    groups: ['static'],
    bases: { database: sha('b'), web: sha('b'), performance: sha('b') },
  })
})

void test('runs of some groups of one commit add up; the release still wants a full run', () => {
  const cache = mkdtempSync(join(tmpdir(), 'tested-'))
  try {
    const record = { file: join(cache, 'historique-tests.jsonl'), depot: '0123456789abcdef' }
    recordGroups(record, sha('a'), ['static', 'database', 'web', 'performance'])
    recordGroups(record, sha('a'), ['browser'])
    recordGroups(record, sha('b'), [])
    assert.deepEqual(readTested(record), [
      {
        commit: sha('a'),
        at: readTested(record)[0]?.at,
        groups: ['browser', 'static', 'database', 'web', 'performance'],
      },
    ])
    const state = { from: sha('a'), head: sha('a'), clean: true }
    // Every group green, run by run: nothing for `pnpm test` to run again, but no full run for the
    // release (règle du porteur, 10 December 2026).
    assert.equal(alreadyTested({ head: sha('a'), tested: readTested(record) }), true)
    assert.match(String(pushRefusal({ ...state, tested: readTested(record) })), /suite partielle/)
    // One group short: refused.
    const short = { file: join(cache, 'autre.jsonl'), depot: record.depot }
    recordGroups(short, sha('a'), ['static', 'database', 'web', 'performance'])
    assert.match(String(pushRefusal({ ...state, tested: readTested(short) })), /n’a pas réussi/)
  } finally {
    rmSync(cache, { recursive: true, force: true })
  }
})

// La 00, 9 December 2026: the lot T's suite ran on 6fdb05f (fast-forward), then main got a merge
// commit aaf25a3 with the same tree. A commit whose tree is that of a tested commit inherits its
// suite: the release takes it, and `pnpm test` has nothing to run again.
void test('a commit with the same tree as a tested one (a lot merged with --no-ff) counts as tested', () => {
  const same = (from: string, to: string) =>
    `${from}..${to}` === `${sha('b')}..${sha('m')}` ? [] : null
  const state = { from: sha('m'), head: sha('m'), clean: true, diff: same }
  assert.equal(pushRefusal({ ...state, tested: [sha('b')] }), null)
  const run = targetFor({ head: sha('m'), tested: [sha('b')], diff: same })
  assert.deepEqual(run.target?.groups, [])
  // Another tree: still refused.
  assert.match(
    String(pushRefusal({ ...state, diff: () => ['src/a.ts'], tested: [sha('b')] })),
    /n’a pas réussi/,
  )
})

// Tâche T, étape 5: a full run asked again on code whose every group already passed.
void test('already tested: every group passed on this code, or on the same tree', () => {
  assert.equal(alreadyTested({ head: sha('a'), tested: [sha('a')] }), true)
  assert.equal(alreadyTested({ head: sha('m'), tested: [sha('a')], diff: () => [] }), true)
  assert.equal(
    alreadyTested({ head: sha('b'), tested: [sha('a')], diff: () => ['src/a.ts'] }),
    false,
  )
  assert.equal(
    alreadyTested({ head: sha('a'), tested: [{ commit: sha('a'), groups: ['static'] }] }),
    false,
  )
})
