// Git access for scripts/starter-update.mjs: the starter cloned into a temporary directory, files
// read at any version. Standard library and the git CLI only.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const run = (cwd, args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

/**
 * Where to clone the starter from: a path (absolute, or starting with `.`), a URL (`https:`,
 * `ssh:`, `git@…`) as is, `owner/name` from GitHub over HTTPS.
 * @public
 * @param {string} repository
 */
export function repositoryUrl(repository) {
  if (/^(\/|\.)/.test(repository) || /^(https?:|ssh:|git@)/.test(repository)) return repository
  return `https://github.com/${repository}.git`
}

/**
 * Clones the starter: a local directory as is (tests, offline work), `owner/name` from GitHub over
 * HTTPS with the workstation's own credentials. Files are read from git, never checked out.
 * @param {string} repository @returns {{ dir: string, cleanup(): void }}
 */
export function fetchStarter(repository) {
  const url = repositoryUrl(repository)
  const dir = mkdtempSync(join(tmpdir(), 'starter-'))
  // A full clone (the starter is small): every file read afterwards is local, so a network error
  // can never pass for a file the starter deleted.
  const args = ['clone', '--quiet', '--no-checkout']
  const result = spawnSync('git', [...args, url, dir], { encoding: 'utf8' })
  if (result.status !== 0) {
    rmSync(dir, { recursive: true, force: true })
    throw new Error(`Starter injoignable (${url}) : ${result.stderr.trim()}`)
  }
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

/**
 * The full commit SHA of `ref`. A branch of a starter cloned from a local folder (`prochaine`)
 * exists there as `origin/<branch>`: read that way too.
 * @param {string} dir @param {string} ref @returns {string}
 */
export function resolveRef(dir, ref) {
  for (const candidate of [ref, `origin/${ref}`])
    try {
      return run(dir, ['rev-parse', '--verify', '--quiet', `${candidate}^{commit}`]).trim()
    } catch {
      // the next spelling
    }
  throw new Error(`Version du starter introuvable : ${ref}`)
}

/** Whether `ancestor` is `rev` or one of its ancestors. */
export function isAncestor(dir, ancestor, rev) {
  return spawnSync('git', ['merge-base', '--is-ancestor', ancestor, rev], { cwd: dir }).status === 0
}

/** @returns {string[]} the commits after `base` up to `tip`, newest first */
export function commitsAfter(dir, base, tip) {
  return run(dir, ['rev-list', `${base}..${tip}`])
    .split('\n')
    .filter(Boolean)
}

/** Whether `path` exists at `rev`. */
function has(dir, rev, path) {
  return spawnSync('git', ['cat-file', '-e', `${rev}:${path}`], { cwd: dir }).status === 0
}

/** The file's bytes at `rev`, or null when it does not exist there; any other failure throws. */
export function show(dir, rev, path) {
  if (!has(dir, rev, path)) return null
  const result = spawnSync('git', ['cat-file', 'blob', `${rev}:${path}`], {
    cwd: dir,
    maxBuffer: 256 * 1024 * 1024,
  })
  if (result.status !== 0) throw new Error(`Lecture impossible : ${rev.slice(0, 7)}:${path}`)
  return result.stdout
}

/** The paths at `rev` whose mode is executable (100755). */
export function executables(dir, rev) {
  return new Set(
    run(dir, ['ls-tree', '-r', '-z', rev])
      .split('\0')
      .filter((entry) => entry.startsWith('100755 '))
      .map((entry) => entry.slice(entry.indexOf('\t') + 1)),
  )
}

/**
 * Every file path at `rev`, with its blob id: one process for all.
 * @param {string} dir @param {string} rev @returns {Map<string, string>}
 */
export function blobIds(dir, rev) {
  const ids = new Map()
  for (const entry of run(dir, ['ls-tree', '-r', '-z', rev]).split('\0')) {
    const tab = entry.indexOf('\t')
    if (tab < 0) continue
    const [, type, id] = entry.slice(0, tab).split(' ')
    if (type === 'blob' && id) ids.set(entry.slice(tab + 1), id)
  }
  return ids
}

/**
 * Git's id of these bytes as a blob, as `git hash-object` gives it in a SHA-1 repository.
 * @param {Buffer} content @returns {string}
 */
export const blobId = (content) =>
  createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex')

/** @returns {string[]} every file path at `rev` */
export function listFiles(dir, rev) {
  return run(dir, ['ls-tree', '-r', '--name-only', '-z', rev]).split('\0').filter(Boolean)
}

/**
 * The starter's named releases (`kit-AAAA-MM-JJ` tags) reached by `target` and not by `base`,
 * oldest first: the releases an update from `base` to `target` crosses.
 * @returns {string[]}
 */
export function releasesBetween(dir, base, target) {
  return run(dir, ['tag', '--list', 'kit-*', '--merged', target, '--no-merged', base])
    .split('\n')
    .filter(Boolean)
    .sort()
}

/** @returns {string[]} the paths a commit changed */
export const changedFiles = (dir, rev) =>
  run(dir, ['show', '--name-only', '--format=', rev]).split('\n').filter(Boolean)

/** @returns {string[]} `<sha7>` of the commits after `base` up to `target`, merges left out, oldest first */
export const commitsBetween = (dir, base, target) =>
  run(dir, ['log', '--no-merges', '--reverse', '--format=%h', `${base}..${target}`])
    .split('\n')
    .filter(Boolean)

/** @returns {string[]} `<sha7> <subject>` of the commits after `base` up to `target` */
export function log(dir, base, target) {
  return run(dir, ['log', '--format=%h %s', `${base}..${target}`])
    .split('\n')
    .filter(Boolean)
}

/**
 * Whether the repository at `dir` has no uncommitted change (untracked files included), apart from
 * the paths in `except` (the tool's own record, written by `adopt` just before an update).
 */
export function isClean(dir, except = []) {
  return run(dir, ['status', '--porcelain', '-z'])
    .split('\0')
    .filter(Boolean)
    .every((entry) => except.includes(entry.slice(3)))
}

/**
 * The last `count` commits of `rev` with their tree hash: `[{ commit, tree }]`, newest first
 * (scripts/init-site.mjs, starter only).
 * @public
 */
export function commitsWithTrees(dir, rev, count) {
  return run(dir, ['log', `-${count}`, '--format=%H %T', rev])
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [commit, tree] = line.split(' ')
      return { commit, tree }
    })
}
