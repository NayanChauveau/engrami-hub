// pnpm menage (scripts/disk-caches.mjs): which build caches go. Fake folders in a temporary folder
// only: Xcode's real DerivedData and the machine's worktrees are never looked at, never removed.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import {
  cacheFolders,
  cachePlan,
  DAY,
  derivedDataToRemove,
  lastActivity,
  removeCache,
  runsIn,
  worktreeCaches,
  xcodeBuild,
} from '../scripts/disk-caches.mjs'
import { repository } from './support/git-repository'

const now = Date.parse('2026-12-21T15:00:00Z')
const folder = () => realpathSync(mkdtempSync(join(tmpdir(), 'caches-')))
const make = (path: string, file = 'cache.bin') => {
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, file), 'x'.repeat(4096))
}
const age = (path: string, ms: number) => {
  const time = new Date(Date.now() - ms)
  utimesSync(path, time, time)
}

void test('the caches of a worktree: .next, then the site’s own; never a path out of it', () => {
  assert.deepEqual(cacheFolders({}), ['.next'])
  assert.deepEqual(
    cacheFolders({ menage: { caches: ['mobile/ios/build', 'mobile/ios/build/'] } }),
    ['.next', 'mobile/ios/build'],
  )
  for (const path of ['../autre', '/Users/x', '', '.', 'a/../../b'])
    assert.throws(() => cacheFolders({ menage: { caches: [path] } }), /menage\.caches/)
  assert.throws(() => cacheFolders({ menage: { caches: 'mobile' } }), /une liste/)
})

void test('a worktree is busy when it changed within a day or a process runs in it', () => {
  assert.equal(runsIn('/r/wt/a', ['node /r/wt/a/node_modules/.bin/next dev']), true)
  assert.equal(runsIn('/r/wt/a', ['du -sk /r/wt/a']), true)
  assert.equal(runsIn('/r/wt/a', ['node /r/wt/ab/x.js', 'cd /r/wt/a-2']), false)
  const root = folder()
  try {
    const tree = (name: string) => join(root, name)
    // a: quiet for two days, its .next and the app's build: both go. b: changed an hour ago.
    // c: quiet, but a dev server runs in it. d: quiet, no cache. e: quiet, gone from the disk.
    make(join(tree('a'), '.next'))
    make(join(tree('a'), 'mobile/ios/build'))
    make(join(tree('b'), '.next'))
    make(join(tree('c'), '.next'))
    mkdirSync(tree('d'))
    const plan = worktreeCaches(
      [
        { path: tree('a'), activity: now - 2 * DAY },
        { path: tree('b'), activity: now - 3600 * 1000 },
        { path: tree('c'), activity: now - 5 * DAY },
        { path: tree('d'), activity: now - 5 * DAY },
        { path: tree('e'), activity: 0 },
      ],
      {
        now,
        commands: [`node ${tree('c')}/node_modules/.bin/next dev -p 3001`],
        caches: ['.next', 'mobile/ios/build', 'mobile/android/build'],
      },
    )
    assert.deepEqual(
      plan.remove.map((entry) => entry.path),
      [join(tree('a'), '.next'), join(tree('a'), 'mobile/ios/build')],
    )
    assert.deepEqual(plan.kept, [tree('b'), tree('c')])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

const plist = (workspace: string, accessed: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n\t<key>LastAccessedDate</key>\n\t<date>${accessed}</date>\n\t<key>WorkspacePath</key>\n\t<string>${workspace}</string>\n</dict>\n</plist>\n`

void test('DerivedData: only this repository’s, gone or unused for a day with a quiet worktree', () => {
  const root = folder()
  try {
    const repo = join(root, 'site')
    const tree = (name: string) => join(repo, '.claude/worktrees', name)
    const workspace = (base: string) => join(base, 'mobile/ios/App.xcworkspace')
    for (const base of [repo, tree('vieux'), tree('recent'), tree('occupe')])
      mkdirSync(workspace(base), { recursive: true })
    const derived = join(root, 'DerivedData')
    const entry = (name: string, path: string, accessedDaysAgo: number) => {
      const dir = join(derived, name)
      make(join(dir, 'Build'))
      const accessed = new Date(now - accessedDaysAgo * DAY).toISOString().replace(/\.\d+Z$/, 'Z')
      writeFileSync(join(dir, 'info.plist'), plist(path, accessed))
      age(join(dir, 'info.plist'), accessedDaysAgo * DAY + (Date.now() - now))
      age(dir, accessedDaysAgo * DAY + (Date.now() - now))
    }
    entry('App-disparu', workspace(tree('parti')), 0)
    entry('App-vieux', workspace(tree('vieux')), 3)
    entry('App-recent', workspace(tree('recent')), 0)
    entry('App-occupe', workspace(tree('occupe')), 3)
    // Another project's (the owner's other project lives outside this repository): never.
    entry('Autre-projet', join(root, 'deepip-workspaces/ws-53/ios/Autre.xcworkspace'), 30)
    entry('Voisin', join(`${repo}-ancien`, 'mobile/ios/App.xcworkspace'), 30)
    // No info.plist, and Xcode's shared folders: left alone here.
    make(join(derived, 'Sans-info'))
    make(join(derived, 'ModuleCache.noindex'))
    const worktrees = [repo, tree('vieux'), tree('recent'), tree('occupe')].map((path) => ({
      path,
      activity: now - 2 * DAY,
    }))
    const removed = derivedDataToRemove(derived, {
      root: repo,
      worktrees,
      now,
      commands: [`xcrun simctl install booted ${tree('occupe')}/mobile/ios/build/App.app`],
    })
    assert.deepEqual(removed, [
      { path: join(derived, 'App-disparu'), reason: 'dossier de travail disparu' },
      { path: join(derived, 'App-vieux'), reason: 'inutilisé depuis 3 jours' },
    ])
    assert.deepEqual(
      derivedDataToRemove(join(root, 'absent'), { root: repo, worktrees, now, commands: [] }),
      [],
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('xcodebuild running puts Xcode’s caches off; a shell naming it does not', () => {
  assert.match(
    xcodeBuild(['/usr/bin/xcodebuild -workspace App.xcworkspace build']) ?? '',
    /xcodebuild/,
  )
  assert.equal(xcodeBuild(['/bin/zsh -c xcodebuild -version', 'node x']), undefined)
})

void test('the last activity of a worktree: git’s marks and every uncommitted file', () => {
  const repo = repository()
  try {
    repo.commit('premier', { '.gitignore': '.claude/\n.next/\n', 'a.txt': 'a' })
    const tree = join(repo.dir, '.claude/worktrees/w')
    repo.git('worktree', 'add', '-q', '-b', 'claude/w', tree)
    make(join(tree, '.next'))
    const gitDir = join(repo.dir, '.git/worktrees/w')
    const old = 3 * DAY
    for (const path of [
      tree,
      join(tree, 'a.txt'),
      join(tree, '.gitignore'),
      join(tree, '.next'),
      join(gitDir, 'index'),
      join(gitDir, 'HEAD'),
      join(gitDir, 'logs/HEAD'),
    ])
      age(path, old)
    assert.ok(Date.now() - lastActivity(tree) > 2 * DAY, 'quiet')
    // `git status` rewrites the index, a cleared cache changes the folder: still quiet.
    execFileSync('git', ['status'], { cwd: tree })
    age(join(gitDir, 'index'), 0)
    rmSync(join(tree, '.next'), { recursive: true })
    assert.ok(Date.now() - lastActivity(tree) > 2 * DAY, 'still quiet')
    // An edit not yet committed, nor added: the worktree is busy again.
    writeFileSync(join(tree, 'a.txt'), 'modifié')
    assert.ok(Date.now() - lastActivity(tree) < DAY, 'busy')
  } finally {
    repo.cleanup()
  }
})

void test('only a known cache is removed', () => {
  const root = folder()
  try {
    const tree = join(root, 'wt')
    const derived = join(root, 'DerivedData')
    make(join(tree, '.next'))
    make(join(tree, 'src'))
    make(join(derived, 'App-abc'))
    const known = { derivedData: derived, worktrees: [tree], caches: ['.next'] }
    assert.throws(() => {
      removeCache(join(tree, 'src'), known)
    }, /Pas un cache/)
    assert.throws(() => {
      removeCache(tree, known)
    }, /Pas un cache/)
    assert.throws(() => {
      removeCache(join(derived, 'App-abc', 'Build'), known)
    }, /Pas un cache/)
    assert.ok(existsSync(join(tree, 'src/cache.bin')))
    removeCache(join(tree, '.next'), known)
    removeCache(join(derived, 'App-abc'), known)
    assert.equal(existsSync(join(tree, '.next')), false)
    assert.equal(existsSync(join(derived, 'App-abc')), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('pnpm menage lists the caches with their size, then clears them with --supprimer', () => {
  const repo = repository()
  const derived = folder()
  try {
    repo.commit('premier', {
      '.gitignore': '.claude/\n.next/\nmobile/ios/build/\n',
      'site.config.json': JSON.stringify({ menage: { caches: ['mobile/ios/build'] } }),
    })
    const tree = (name: string) => join(repo.dir, '.claude/worktrees', name)
    for (const name of ['calme', 'active']) {
      repo.git('worktree', 'add', '-q', '-b', `claude/${name}`, tree(name))
      make(join(tree(name), '.next'))
    }
    make(join(tree('calme'), 'mobile/ios/build'))
    make(join(repo.dir, '.next'))
    for (const path of [
      tree('calme'),
      ...['index', 'HEAD', 'logs/HEAD'].map((n) => join(repo.dir, '.git/worktrees/calme', n)),
    ])
      age(path, 2 * DAY)
    make(join(derived, 'ModuleCache.noindex'))
    const menage = (...args: string[]) =>
      spawnSync(process.execPath, [resolve('scripts/disk-hygiene.mjs'), ...args], {
        cwd: repo.dir,
        encoding: 'utf8',
        env: {
          ...process.env,
          DISK_HYGIENE_DOCKER: 'off',
          DISK_ALERT_GB: '0',
          MENAGE_DERIVED_DATA: derived,
          MENAGE_MODULECACHE_GB: '0',
          // The machine's own processes stay out: a real xcodebuild would put Xcode's caches off.
          MENAGE_PROCESSES: '',
        },
      })
    const listed = menage()
    assert.equal(listed.status, 0, listed.stderr)
    assert.match(
      listed.stdout,
      /Caches de construction \(\.next, mobile\/ios\/build des worktrees inactifs depuis un jour, Xcode\) : 3,/,
    )
    assert.match(
      listed.stdout,
      /^ {2}\.claude\/worktrees\/calme\/\.next \(0,0 Go, inactif depuis 2 jours\)$/m,
    )
    assert.match(listed.stdout, /calme\/mobile\/ios\/build/)
    assert.match(listed.stdout, /ModuleCache\.noindex \(0,0 Go, plus de 0,0 Go\)/)
    assert.match(listed.stdout, /Gardés, une session y travaille : \.claude\/worktrees\/active/)
    assert.match(listed.stdout, /Pour les effacer : pnpm menage --supprimer/)
    assert.ok(existsSync(join(tree('calme'), '.next')), 'only listed')
    const cleared = menage('--supprimer')
    assert.equal(cleared.status, 0, cleared.stderr)
    assert.match(cleared.stdout, /effacé : \.claude\/worktrees\/calme\/\.next/)
    assert.equal(existsSync(join(tree('calme'), '.next')), false)
    assert.equal(existsSync(join(tree('calme'), 'mobile/ios/build')), false)
    assert.equal(existsSync(join(derived, 'ModuleCache.noindex')), false)
    // The busy worktree, the main checkout and the code stay.
    assert.ok(existsSync(join(tree('active'), '.next')))
    assert.ok(existsSync(join(repo.dir, '.next')))
    assert.ok(existsSync(join(tree('calme'), 'site.config.json')))
    assert.equal(
      execFileSync('git', ['status', '--porcelain'], { cwd: tree('calme'), encoding: 'utf8' }),
      '',
    )
    // cachePlan from the same folders: nothing left to clear.
    const again = cachePlan({
      root: repo.dir,
      here: repo.dir,
      worktrees: [repo.dir, tree('calme'), tree('active')],
      config: { menage: { caches: ['mobile/ios/build'] } },
      now: Date.now(),
      commands: [],
      derivedData: derived,
    })
    assert.equal(again.caches.length, 0)
  } finally {
    repo.cleanup()
    rmSync(derived, { recursive: true, force: true })
  }
})
