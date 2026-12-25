/**
 * The build caches `pnpm menage` clears (scripts/disk-hygiene.mjs). The disk filled up three times
 * from 20 to 21 December 2026 (860 MB left, Docker's storage broken, the machine's gate down): every
 * worktree kept its `.next` (3 to 6 GB) and its Xcode DerivedData folder (about 4 GB) for weeks
 * after its session, and Xcode's shared ModuleCache.noindex grew to 8.7 GB.
 *
 * Only caches, which their tool rebuilds by itself: never code, a branch or uncommitted work.
 *
 * - A worktree's caches (`.next`, plus the site's `menage.caches` of site.config.json, such as an
 *   app's native build folders) go once the worktree is quiet: nothing changed in it for a day
 *   (git's HEAD and reflog, every uncommitted file) and no process runs in it. Never the
 *   main checkout's, never a busy worktree's.
 * - Xcode's DerivedData folders of this repository (found by the WorkspacePath of their
 *   info.plist, so never another project's): the ones whose worktree is gone, and the ones unused
 *   for a day whose worktree is quiet.
 * - Xcode's ModuleCache.noindex, shared by every project, once over MENAGE_MODULECACHE_GB (5 GB).
 * - Xcode's part waits while xcodebuild runs: a build would lose its files under it.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'

/** A path of the worktree, without `./` nor a trailing slash. @param {string} path */
const tidy = (path) => normalize(path).replace(/\/+$/, '')

export const DAY = 24 * 3600 * 1000
/** The caches of any site's worktree; a site adds its own with `menage.caches`. */
export const DEFAULT_CACHES = ['.next']

/**
 * The cache folders of a worktree, relative to it: the starter's, then the site's own
 * (`menage.caches` of site.config.json). A path that leaves the worktree, or an empty one, is
 * refused: it would not be a cache of the worktree.
 * @param {unknown} config site.config.json, parsed
 * @returns {string[]}
 */
export function cacheFolders(config) {
  const extra = /** @type {{ menage?: { caches?: unknown } }} */ (config ?? {}).menage?.caches ?? []
  if (!Array.isArray(extra)) throw new Error('site.config.json : menage.caches est une liste.')
  for (const path of extra) {
    const clean = typeof path === 'string' ? tidy(path) : ''
    if (!clean || clean === '.' || isAbsolute(clean) || clean.startsWith('..'))
      throw new Error(
        `site.config.json : menage.caches, « ${String(path)} » n'est pas un dossier du worktree.`,
      )
  }
  return [...new Set([...DEFAULT_CACHES, ...extra.map((path) => tidy(path))])]
}

/** @param {string} path @returns {number} its modification time (ms), 0 when absent */
const mtime = (path) => {
  try {
    return statSync(path).mtimeMs
  } catch {
    return 0
  }
}

/**
 * When something last changed in a worktree (ms): its HEAD and reflog (a commit, a checkout, a
 * rebase, in its own git folder), and each uncommitted or untracked file. Neither git's index nor
 * the worktree's own folder: `git status` rewrites the index (pnpm menage itself runs it), and
 * clearing a cache changes the folder. Ignored files (the caches) do not count.
 * @param {string} path
 */
export function lastActivity(path) {
  const git = (args) => spawnSync('git', args, { cwd: path, encoding: 'utf8' })
  const gitDir = git(['rev-parse', '--absolute-git-dir']).stdout.trim()
  const marks = gitDir ? ['HEAD', 'logs/HEAD'].map((name) => mtime(join(gitDir, name))) : []
  const changed = git(['status', '--porcelain', '-z']).stdout.split('\0').filter(Boolean)
  // `XY path` (a rename carries its old path in the next entry, already counted by the new one).
  const files = changed.slice(0, 500).map((entry) => mtime(join(path, entry.slice(3))))
  return Math.max(0, ...marks, ...files)
}

/**
 * Whether a command of the process list runs in (or names) a folder: a dev server, a build, a test.
 * @param {string} path @param {string[]} commands
 */
export const runsIn = (path, commands) =>
  commands.some(
    (line) => line.includes(`${path}${sep}`) || line.endsWith(path) || line.includes(`${path} `),
  )

/**
 * Whether a worktree is busy: changed within a day, or a process runs in it.
 * @param {{ path: string, activity: number }} worktree
 * @param {{ now: number, commands: string[] }} context
 */
export const busy = (worktree, { now, commands }) =>
  now - worktree.activity < DAY || runsIn(worktree.path, commands)

/**
 * The xcodebuild running, if any (`expo run:ios` builds through it).
 * @param {string[]} commands
 */
export const xcodeBuild = (commands) =>
  commands.find(
    (line) => /(^|\/)xcodebuild(\s|$)/.test(line) && !/^(\S*\/)?(ba|z)?sh -c /.test(line),
  )

/**
 * The caches of the quiet worktrees, and the busy worktrees that keep theirs.
 * @param {{ path: string, activity: number }[]} worktrees the repository's, main checkout excluded
 * @param {{ now: number, commands: string[], caches: string[] }} context
 * @returns {{ remove: { path: string, worktree: string, quiet: number }[], kept: string[] }}
 */
export function worktreeCaches(worktrees, { now, commands, caches }) {
  const remove = []
  const kept = []
  for (const worktree of worktrees) {
    const present = caches
      .map((cache) => join(worktree.path, cache))
      .filter((path) => existsSync(path))
    if (!present.length) continue
    if (busy(worktree, { now, commands })) {
      kept.push(worktree.path)
      continue
    }
    for (const path of present)
      remove.push({ path, worktree: worktree.path, quiet: now - worktree.activity })
  }
  return { remove, kept }
}

/**
 * The WorkspacePath and LastAccessedDate of a DerivedData folder's info.plist (XML, as Xcode writes
 * it; a binary one goes through plutil when there is one).
 * @param {string} folder
 * @returns {{ workspace: string, accessed: number } | null}
 */
export function derivedDataInfo(folder) {
  const file = join(folder, 'info.plist')
  let text = ''
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return null
  }
  if (text.startsWith('bplist')) {
    const converted = spawnSync('plutil', ['-convert', 'xml1', '-o', '-', file], {
      encoding: 'utf8',
    })
    if (converted.status !== 0) return null
    text = converted.stdout
  }
  const value = (key, tag) =>
    text.match(new RegExp(`<key>${key}</key>\\s*<${tag}>([^<]*)</${tag}>`))?.[1]
  const workspace = value('WorkspacePath', 'string')
  if (!workspace) return null
  const date = Date.parse(value('LastAccessedDate', 'date') ?? '')
  return {
    workspace,
    accessed: Math.max(Number.isNaN(date) ? 0 : date, mtime(folder), mtime(file)),
  }
}

/**
 * This repository's DerivedData folders that can go: their worktree is gone, or they were not
 * used for a day and their worktree is quiet. Another project's (another WorkspacePath) are never
 * looked at.
 * @param {string} derivedData Xcode's DerivedData folder
 * @param {{ root: string, worktrees: { path: string, activity: number }[], now: number,
 *   commands: string[] }} context root: the main checkout; worktrees: all of them, main included
 * @returns {{ path: string, reason: string }[]}
 */
export function derivedDataToRemove(derivedData, { root, worktrees, now, commands }) {
  if (!existsSync(derivedData)) return []
  const inside = (path, folder) => path === folder || path.startsWith(`${folder}${sep}`)
  return readdirSync(derivedData, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.endsWith('.noindex'))
    .flatMap((entry) => {
      const path = join(derivedData, entry.name)
      const info = derivedDataInfo(path)
      if (!info || !inside(info.workspace, root)) return []
      // The worktree it was built from: the longest one holding its workspace.
      const owner = worktrees
        .filter((worktree) => inside(info.workspace, worktree.path))
        .sort((a, b) => b.path.length - a.path.length)[0]
      if (!owner || !existsSync(info.workspace))
        return [{ path, reason: 'dossier de travail disparu' }]
      if (now - info.accessed < DAY || busy(owner, { now, commands })) return []
      return [{ path, reason: `inutilisé depuis ${days(now - info.accessed)}` }]
    })
}

/** @param {number} ms */
export const days = (ms) => {
  const count = Math.floor(ms / DAY)
  return count <= 1 ? 'plus d’un jour' : `${String(count)} jours`
}

/** @param {string} path @returns {number} its size on disk, in bytes */
export function size(path) {
  const result = spawnSync('du', ['-sk', path], { encoding: 'utf8' })
  return (Number(result.stdout.split(/\s/)[0]) || 0) * 1024
}

/** @param {number} bytes */
export const gigabytes = (bytes) => `${(bytes / 1e9).toFixed(1).replace('.', ',')} Go`

/**
 * Removes a cache, after checking it is one: a cache folder of a known worktree, or a folder right
 * inside Xcode's DerivedData. Anything else is a bug, and nothing is removed.
 * @param {string} path
 * @param {{ derivedData: string, worktrees: string[], caches: string[] }} known
 */
export function removeCache(path, { derivedData, worktrees, caches }) {
  const isWorktreeCache = worktrees.some((worktree) =>
    caches.some((cache) => resolve(worktree, cache) === resolve(path)),
  )
  const isXcode = resolve(dirname(path)) === resolve(derivedData) && basename(path) !== ''
  if (!isWorktreeCache && !isXcode) throw new Error(`Pas un cache, rien n'est effacé : ${path}`)
  rmSync(path, { recursive: true, force: true })
}

/** Xcode's DerivedData folder (MENAGE_DERIVED_DATA to move it, for the tests). */
export const derivedDataFolder = () =>
  process.env['MENAGE_DERIVED_DATA'] ??
  join(homedir(), 'Library', 'Developer', 'Xcode', 'DerivedData')

/** The ModuleCache.noindex limit, in bytes (MENAGE_MODULECACHE_GB, 5 by default). */
export const moduleCacheLimit = () => Number(process.env['MENAGE_MODULECACHE_GB'] ?? 5) * 1e9

/**
 * Everything `pnpm menage` would clear, with sizes.
 * @param {{ root: string, here: string, worktrees: string[], config: unknown, now: number,
 *   commands: string[], derivedData?: string }} context worktrees: every worktree path, main first
 * @returns {{ caches: { path: string, bytes: number, why: string }[], kept: string[],
 *   xcodePutOff: string | undefined, total: number, folders: string[], derivedData: string }}
 */
export function cachePlan({
  root,
  here,
  worktrees,
  config,
  now,
  commands,
  derivedData = derivedDataFolder(),
}) {
  const folders = cacheFolders(config)
  const real = (path) => {
    try {
      return realpathSync(path)
    } catch {
      return path
    }
  }
  const all = worktrees
    .filter((path) => existsSync(path))
    .map((path) => ({ path, activity: lastActivity(path) }))
  const others = all.filter(
    (worktree) => real(worktree.path) !== real(root) && real(worktree.path) !== real(here),
  )
  const { remove, kept } = worktreeCaches(others, { now, commands, caches: folders })
  const caches = remove.map((entry) => ({
    path: entry.path,
    bytes: size(entry.path),
    why: `inactif depuis ${days(entry.quiet)}`,
  }))
  const xcodePutOff = xcodeBuild(commands)
  if (!xcodePutOff) {
    for (const entry of derivedDataToRemove(derivedData, { root, worktrees: all, now, commands }))
      caches.push({ path: entry.path, bytes: size(entry.path), why: entry.reason })
    const moduleCache = join(derivedData, 'ModuleCache.noindex')
    if (existsSync(moduleCache)) {
      const bytes = size(moduleCache)
      if (bytes > moduleCacheLimit())
        caches.push({ path: moduleCache, bytes, why: `plus de ${gigabytes(moduleCacheLimit())}` })
    }
  }
  const total = caches.reduce((sum, entry) => sum + entry.bytes, 0)
  return {
    caches,
    kept,
    xcodePutOff,
    total,
    folders,
    derivedData,
    worktrees: all.map((w) => w.path),
  }
}

/** @param {string} root @param {string} path */
export const shown = (root, path) => {
  const inRoot = relative(root, path)
  return inRoot.startsWith('..') ? path.replace(homedir(), '~') : inRoot
}
