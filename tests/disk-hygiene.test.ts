// pnpm menage (scripts/disk-hygiene.mjs): free space, the weekly Docker cleanup, merged worktrees.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { diskAlert, imageBuild, parseWorktrees, pruneDue } from '../scripts/disk-hygiene.mjs'
import { repository } from './support/git-repository'

const script = resolve('scripts/disk-hygiene.mjs')

void test('an alert under 30 GB free, none above', () => {
  assert.equal(diskAlert(31, 30), null)
  assert.match(
    diskAlert(12.4, 30) ?? '',
    /^⚠ Disque presque plein : 12 Go libres \(alerte sous 30 Go\)/,
  )
  // With the build caches measured: what pnpm menage --supprimer would free.
  assert.match(
    diskAlert(12.4, 30, 4.4e9) ?? '',
    /pnpm menage --supprimer \(environ 4,4 Go de caches de construction\), puis pnpm menage --docker\.$/,
  )
})

void test('Docker is cleaned once a week', () => {
  const day = 24 * 3600 * 1000
  assert.equal(pruneDue(null, Date.now()), true)
  assert.equal(pruneDue(0, 6 * day), false)
  assert.equal(pruneDue(0, 7 * day), true)
})

void test('the worktrees of git worktree list --porcelain', () => {
  const text = [
    'worktree /repo\nHEAD 1111\nbranch refs/heads/main',
    'worktree /repo/.claude/worktrees/a\nHEAD 2222\nbranch refs/heads/claude/a',
    'worktree /repo/.claude/worktrees/b\nHEAD 3333\ndetached',
    'worktree /repo/.claude/worktrees/c\nHEAD 4444\nbranch refs/heads/claude/c\nlocked en cours',
    '',
  ].join('\n\n')
  assert.deepEqual(parseWorktrees(text), [
    { path: '/repo', branch: 'main', locked: false },
    { path: '/repo/.claude/worktrees/a', branch: 'claude/a', locked: false },
    { path: '/repo/.claude/worktrees/b', branch: null, locked: false },
    { path: '/repo/.claude/worktrees/c', branch: 'claude/c', locked: true },
  ])
})

void test('pnpm menage lists the merged worktrees, then removes them with --supprimer', () => {
  const repo = repository()
  try {
    repo.commit('premier', { '.gitignore': '.claude/\n' })
    const tree = (name: string) => join(repo.dir, '.claude/worktrees', name)
    // a: its own commit, merged into main, clean: removable.
    repo.git('worktree', 'add', '-q', '-b', 'claude/a', tree('a'))
    writeFileSync(join(tree('a'), 'a.txt'), 'a')
    execFileSync('git', ['add', '-A'], { cwd: tree('a') })
    execFileSync('git', ['commit', '-q', '-m', 'a'], { cwd: tree('a') })
    repo.git('merge', '-q', '--ff-only', 'claude/a')
    // b: just started from main, no commit of its own; c: merged, but with uncommitted work.
    repo.git('worktree', 'add', '-q', '-b', 'claude/b', tree('b'))
    repo.git('worktree', 'add', '-q', '-b', 'claude/c', tree('c'), 'claude/a')
    writeFileSync(join(tree('c'), 'brouillon.txt'), 'pas encore committé')
    // d: its own commit, not merged; e: detached; f: locked.
    repo.git('worktree', 'add', '-q', '-b', 'claude/d', tree('d'))
    writeFileSync(join(tree('d'), 'd.txt'), 'd')
    execFileSync('git', ['add', '-A'], { cwd: tree('d') })
    execFileSync('git', ['commit', '-q', '-m', 'd'], { cwd: tree('d') })
    repo.git('worktree', 'add', '-q', '--detach', tree('e'))
    repo.git('worktree', 'add', '-q', '--lock', '-b', 'claude/f', tree('f'))
    const menage = (...args: string[]) =>
      spawnSync(process.execPath, [script, ...args], {
        cwd: repo.dir,
        encoding: 'utf8',
        // Xcode's real DerivedData is never looked at: an empty folder of the test.
        env: {
          ...process.env,
          DISK_HYGIENE_DOCKER: 'off',
          DISK_ALERT_GB: '1000000',
          MENAGE_DERIVED_DATA: join(repo.dir, '.claude/DerivedData'),
        },
      })
    const listed = menage()
    assert.equal(listed.status, 0, listed.stderr)
    assert.match(listed.stdout, /^Espace libre : \d+ Go$/m)
    assert.match(
      listed.stdout,
      /Worktrees fusionnés dans main : 1\n {2}.*worktrees\/a \(claude\/a\)/,
    )
    assert.match(listed.stdout, /worktrees\/b : aucun commit propre/)
    assert.match(listed.stdout, /worktrees\/d : pas fusionnée dans main/)
    assert.match(listed.stdout, /worktrees\/e : sans branche \(HEAD détachée\)/)
    assert.match(listed.stdout, /worktrees\/f : verrouillé/)
    assert.match(listed.stdout, /⚠ Disque presque plein/)
    assert.match(listed.stdout, /worktrees\/c : (aucun commit propre|travail non committé)/)
    assert.ok(existsSync(tree('a')), 'only listed')
    const removed = menage('--supprimer')
    assert.equal(removed.status, 0, removed.stderr)
    assert.match(removed.stdout, /supprimé : .*worktrees\/a \(claude\/a\)/)
    assert.equal(existsSync(tree('a')), false)
    assert.equal(repo.git('branch', '--list', 'claude/a'), '')
    assert.ok(existsSync(tree('b')) && existsSync(join(tree('c'), 'brouillon.txt')))
  } finally {
    repo.cleanup()
  }
})

void test('an image being built is seen; a shell that only names one is not', () => {
  assert.equal(
    imageBuild(['/usr/bin/docker buildx build --target production .', 'node x']),
    '/usr/bin/docker buildx build --target production .',
  )
  assert.equal(imageBuild(['docker compose up --build -d web']), 'docker compose up --build -d web')
  assert.equal(
    imageBuild(['docker buildx bake -f docker-compose.dev.yml --load web']),
    'docker buildx bake -f docker-compose.dev.yml --load web',
  )
  assert.equal(
    imageBuild(['/bin/zsh -c source snapshot.sh && docker build .', 'com.docker.build --log']),
    undefined,
  )
})

void test('the weekly Docker cleanup: once a week, never while an image is built', () => {
  const home = mkdtempSync(join(tmpdir(), 'menage-'))
  try {
    const bin = join(home, 'bin')
    mkdirSync(bin)
    const tool = (name: string, body: string) => {
      writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`)
      chmodSync(join(bin, name), 0o755)
    }
    tool(
      'docker',
      'case "$1" in info) echo 27.0 ;; builder) echo "Total: 1.5GB" ;; image) echo "Total reclaimed space: 300MB" ;; esac',
    )
    tool('ps', 'cat "$HOME/ps.txt" 2>/dev/null; exit 0')
    const routine = () =>
      spawnSync(
        process.execPath,
        ['--input-type=module', '-e', `(await import(${JSON.stringify(script)})).routineHygiene()`],
        {
          encoding: 'utf8',
          // Only what the routine reads: the machine's own CI, HOME or Docker never decide it.
          env: {
            HOME: home,
            PATH: `${bin}:${process.env['PATH'] ?? ''}`,
            DISK_ALERT_GB: '1000000',
            NODE_ENV: 'test',
          },
        },
      )
    // Another session builds an image: put off.
    writeFileSync(join(home, 'ps.txt'), 'docker build -t app .\n')
    const busy = routine()
    assert.match(
      busy.stdout,
      /Nettoyage Docker remis : une image est en construction \(docker build/,
    )
    assert.match(busy.stderr, /⚠ Disque presque plein/)
    rmSync(join(home, 'ps.txt'))
    const cleaned = routine()
    assert.match(cleaned.stdout, /libéré : 1\.5GB\n {2}libéré : 300MB/)
    assert.ok(existsSync(join(home, '.cache/test-suites/docker-prune.json')))
    // Within the week: nothing.
    assert.doesNotMatch(routine().stdout, /Nettoyage/)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
