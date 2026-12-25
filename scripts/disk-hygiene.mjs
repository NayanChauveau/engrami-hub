#!/usr/bin/env node
/**
 * The machine's disk, kept clear (pnpm menage [--supprimer] [--docker]). On 3 December 2026 a full
 * disk broke Docker in the middle of the day: Docker build caches and abandoned worktrees.
 *
 * - Free space: an alert under 30 GB (DISK_ALERT_GB to move it).
 * - Docker: once a week, the build cache older than a week and the dangling images are removed
 *   (`docker builder prune --filter until=168h`, `docker image prune`): recent builds stay fast.
 *   Never while an image is being built, never a volume or a container. --docker: now.
 * - Build caches (scripts/disk-caches.mjs): the `.next` of worktrees quiet for a day (plus the
 *   site's `menage.caches`), this repository's Xcode DerivedData whose worktree is gone or unused
 *   for a day, Xcode's ModuleCache.noindex over 5 GB. Listed with their size; cleared with
 *   --supprimer. The disk filled up three times on 20 and 21 December 2026 with them.
 * - Worktrees of this repository whose work is merged: listed; removed with --supprimer, their
 *   branch too (`git branch -d`, merged only). Only a worktree whose branch had commits of its own
 *   (a fresh one, just started from main, is never taken), all of them in main now, and nothing
 *   uncommitted or untracked; never the one this runs in, nor a locked one.
 *
 * `pnpm test` (tests/run.mjs) runs the first two at its start, outside CI; its alert says what
 * `pnpm menage --supprimer` would free.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, realpathSync, statfsSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { cachePlan, gigabytes, removeCache, shown } from './disk-caches.mjs'

const WEEK = 7 * 24 * 3600 * 1000
const say = (text) => console.log(text)

/**
 * @param {string} [path]
 * @returns {number} free space in GB
 */
export function freeGigabytes(path = '.') {
  const stats = statfsSync(path)
  return (stats.bavail * stats.bsize) / 1e9
}

/**
 * The alert, when free space is short, with what `pnpm menage --supprimer` would free when known.
 * @param {number} free GB
 * @param {number} [threshold] GB
 * @param {number | null} [freeable] bytes of build caches it would clear
 * @returns {string | null}
 */
export function diskAlert(
  free,
  threshold = Number(process.env['DISK_ALERT_GB'] ?? 30),
  freeable = null,
) {
  if (free >= threshold) return null
  const gain = freeable ? ` (environ ${gigabytes(freeable)} de caches de construction)` : ''
  return `⚠ Disque presque plein : ${free.toFixed(0)} Go libres (alerte sous ${String(threshold)} Go). Docker casse quand il manque de place : pnpm menage --supprimer${gain}, puis pnpm menage --docker.`
}

/**
 * Whether the weekly Docker cleanup is due.
 * @param {number | null} last time of the last one (ms), or null
 * @param {number} now
 */
export const pruneDue = (last, now) => last === null || now - last >= WEEK

/**
 * The worktrees of `git worktree list --porcelain`.
 * @param {string} text
 * @returns {{ path: string, branch: string | null, locked: boolean }[]}
 */
export function parseWorktrees(text) {
  return text
    .split('\n\n')
    .filter((block) => block.trim())
    .map((block) => {
      const lines = block.split('\n')
      const field = (name) =>
        lines.find((line) => line.startsWith(`${name} `))?.slice(name.length + 1)
      return {
        path: field('worktree') ?? '',
        branch: field('branch')?.replace(/^refs\/heads\//, '') ?? null,
        locked: lines.some((line) => line === 'locked' || line.startsWith('locked ')),
      }
    })
}

const stampFile = () => join(homedir(), '.cache', 'test-suites', 'docker-prune.json')
const docker = (args) => spawnSync('docker', args, { encoding: 'utf8' })

/**
 * The command of an image being built (another session's heavy task), if any, among the process
 * list's commands. A shell that only names it (`zsh -c "… docker build …"`) builds nothing.
 * @param {string[]} commands
 * @returns {string | undefined}
 */
export const imageBuild = (commands) =>
  commands.find(
    (line) =>
      /docker(-buildx)? (build|buildx (build|bake))|docker[- ]compose .*\bbuild\b/.test(line) &&
      !/^(\S*\/)?(ba|z)?sh -c /.test(line),
  )

const building = () =>
  imageBuild(execFileSync('ps', ['-Ao', 'command='], { encoding: 'utf8' }).split('\n'))

/**
 * The weekly Docker cleanup (build cache older than a week, dangling images).
 * @param {{ force?: boolean, now?: number }} [options]
 */
export function dockerPrune({ force = false, now = Date.now() } = {}) {
  // DISK_HYGIENE_DOCKER=off: Docker left alone (the script's own tests).
  if (process.env['DISK_HYGIENE_DOCKER'] === 'off') return
  let last = null
  try {
    last = Number(JSON.parse(readFileSync(stampFile(), 'utf8')).last) || null
  } catch {}
  if (!force && !pruneDue(last, now)) return
  if (docker(['info', '--format', '{{.ServerVersion}}']).status !== 0) return
  const build = building()
  if (build)
    return say(`Nettoyage Docker remis : une image est en construction (${build.slice(0, 100)}).`)
  say(
    'Nettoyage Docker de la semaine (cache de construction de plus de 7 jours, images orphelines)…',
  )
  const cache = docker(['builder', 'prune', '--force', '--filter', 'until=168h'])
  const images = docker(['image', 'prune', '--force'])
  for (const result of [cache, images]) {
    const freed = result.stdout.match(/Total(?: reclaimed space)?:\s*(.+)/i)?.[1]
    if (freed) say(`  libéré : ${freed.trim()}`)
  }
  mkdirSync(join(homedir(), '.cache', 'test-suites'), { recursive: true })
  writeFileSync(stampFile(), JSON.stringify({ last: now }))
}

/** The commands running on the machine; MENAGE_PROCESSES (one per line) stands for them in a test. */
const processes = () =>
  process.env['MENAGE_PROCESSES'] !== undefined
    ? process.env['MENAGE_PROCESSES'].split('\n')
    : (spawnSync('ps', ['-Aww', '-o', 'command='], { encoding: 'utf8' }).stdout?.split('\n') ?? [])

/**
 * The build caches `pnpm menage` would clear here (scripts/disk-caches.mjs).
 * @param {number} [now]
 */
export function buildCaches(now = Date.now()) {
  const root = git(['rev-parse', '--show-toplevel']).stdout.trim()
  let config = {}
  try {
    config = JSON.parse(readFileSync(join(root, 'site.config.json'), 'utf8'))
  } catch {}
  const worktrees = parseWorktrees(git(['worktree', 'list', '--porcelain']).stdout).map(
    (w) => w.path,
  )
  return cachePlan({
    root: worktrees[0] ?? root,
    here: root,
    worktrees,
    config,
    now,
    commands: processes(),
  })
}

/** What `pnpm test` does at its start: the alert, and the weekly Docker cleanup. */
export function routineHygiene() {
  if (process.env['CI']) return
  try {
    const free = freeGigabytes()
    // The caches are only measured when the alert shows (a few seconds of `du`).
    const alert = diskAlert(free, undefined, diskAlert(free) ? buildCaches().total : null)
    if (alert) console.warn(`\n${alert}\n`)
    dockerPrune()
  } catch (error) {
    // Hygiene never stops a test suite.
    say(`Hygiène du disque sautée : ${error instanceof Error ? error.message : String(error)}`)
  }
}

const git = (args, cwd = '.') => spawnSync('git', args, { cwd, encoding: 'utf8' })

/**
 * The worktrees whose work is merged into the base, and why the others stay.
 * @param {string} base
 */
export function mergedWorktrees(base) {
  const here = realpathSync(git(['rev-parse', '--show-toplevel']).stdout.trim())
  const all = parseWorktrees(git(['worktree', 'list', '--porcelain']).stdout)
  const main = all[0]?.path
  return all
    .filter((entry) => entry.path !== main)
    .map((entry) => {
      const reason = (() => {
        if (entry.locked) return 'verrouillé'
        if (realpathSync(entry.path) === here) return 'dossier courant'
        if (!entry.branch) return 'sans branche (HEAD détachée)'
        if (git(['merge-base', '--is-ancestor', entry.branch, base]).status !== 0)
          return `pas fusionnée dans ${base}`
        // A branch with no commit of its own (only « Created from » in its reflog) just started.
        const reflog = git(['reflog', 'show', '--format=%gs', entry.branch]).stdout
        if (!/^(commit|merge|rebase|pull|reset)/m.test(reflog)) return 'aucun commit propre'
        if (git(['status', '--porcelain'], entry.path).stdout.trim()) return 'travail non committé'
        return null
      })()
      return { ...entry, reason }
    })
}

function main() {
  const args = process.argv.slice(2)
  const remove = args.includes('--supprimer')
  const base = args.find((arg) => !arg.startsWith('--')) ?? 'main'
  const free = freeGigabytes()
  say(`Espace libre : ${free.toFixed(0)} Go`)
  const alert = diskAlert(free)
  if (alert) say(alert)
  dockerPrune({ force: args.includes('--docker') })
  const plan = buildCaches()
  const root = plan.worktrees[0] ?? '.'
  say(
    `\nCaches de construction (${plan.folders.join(', ')} des worktrees inactifs depuis un jour, Xcode) : ${String(plan.caches.length)}, ${gigabytes(plan.total)}`,
  )
  for (const entry of plan.caches) {
    const line = `${shown(root, entry.path)} (${gigabytes(entry.bytes)}, ${entry.why})`
    if (!remove) {
      say(`  ${line}`)
      continue
    }
    try {
      removeCache(entry.path, {
        derivedData: plan.derivedData,
        worktrees: plan.worktrees,
        caches: plan.folders,
      })
      say(`  effacé : ${line}`)
    } catch (error) {
      say(`  gardé : ${line} (${error instanceof Error ? error.message : String(error)})`)
    }
  }
  if (plan.kept.length)
    say(
      `Gardés, une session y travaille : ${plan.kept.map((path) => shown(root, path)).join(', ')}`,
    )
  if (plan.xcodePutOff)
    say(`Caches Xcode remis : une construction tourne (${plan.xcodePutOff.slice(0, 100)}).`)
  if (plan.caches.length && !remove)
    say(`Pour les effacer : pnpm menage --supprimer (${gigabytes(plan.total)})`)
  const worktrees = mergedWorktrees(base)
  const done = worktrees.filter((entry) => entry.reason === null)
  say(`\nWorktrees fusionnés dans ${base} : ${String(done.length)}`)
  for (const entry of done) {
    if (!remove) {
      say(`  ${entry.path} (${String(entry.branch)})`)
      continue
    }
    const removed = git(['worktree', 'remove', entry.path])
    if (removed.status !== 0) {
      say(`  gardé : ${entry.path} (${removed.stderr.trim()})`)
      continue
    }
    if (entry.branch) git(['branch', '-d', entry.branch])
    say(`  supprimé : ${entry.path} (${String(entry.branch)})`)
  }
  const kept = worktrees.filter((entry) => entry.reason !== null)
  if (kept.length) {
    say('Gardés :')
    for (const entry of kept) say(`  ${entry.path} : ${String(entry.reason)}`)
  }
  if (done.length && !remove) say('\nPour les supprimer : pnpm menage --supprimer')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main()
