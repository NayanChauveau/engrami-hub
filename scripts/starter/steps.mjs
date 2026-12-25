// The starter's migration steps: what an update must do in a site beyond copying the starter's
// files (a file handed over then moved, an import renamed, a setting added to site.config.json).
// Each step is one file, scripts/starter/steps/<AAAA-MM-JJ-nom>.mjs, committed with the change it
// goes with. An update plays, in name order, the steps the starter has at the new version and did
// not have at the site's recorded one: a site made or updated past a step has it already. A step
// is played once in a normal update, but must stay safe to play again (a failed update restored by
// git and retried). Standard library only, like the rest of the update tool.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { listFiles, show } from './git.mjs'

export const STEPS = 'scripts/starter/steps/'
export const HELPERS = 'scripts/starter/step-helpers.mjs'
const NAME = /^scripts\/starter\/steps\/(\d{4}-\d{2}-\d{2}-[a-z0-9-]+)\.mjs$/

/** The step names of the starter at `rev`, in the order they play. */
export function stepsAt(dir, rev) {
  return listFiles(dir, rev)
    .map((path) => NAME.exec(path)?.[1])
    .filter((name) => name !== undefined)
    .sort()
}

/** The steps to play from `base` to `target`: at `target`, not at `base`. */
export const pendingSteps = (dir, base, target) => {
  const before = new Set(stepsAt(dir, base))
  return stepsAt(dir, target).filter((name) => !before.has(name))
}

/**
 * What a step may do in the site, relative to its root. Every change is noted for the report.
 * @param {string[]} changes
 */
function siteFor(changes) {
  return {
    exists: (path) => existsSync(path),
    // The site's files as git sees them, new ones of this update included, ignored ones left out.
    files: () =>
      spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
        encoding: 'utf8',
      })
        .stdout.split('\0')
        .filter((path) => path && existsSync(path)),
    read: (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null),
    write: (path, text) => {
      mkdirSync(dirname(path) || '.', { recursive: true })
      writeFileSync(path, text)
      changes.push(`écrit ${path}`)
    },
    remove: (path) => {
      if (!existsSync(path)) return
      rmSync(path)
      changes.push(`supprimé ${path}`)
    },
    move: (from, to) => {
      if (!existsSync(from)) return
      mkdirSync(dirname(to) || '.', { recursive: true })
      writeFileSync(to, readFileSync(from))
      rmSync(from)
      changes.push(`déplacé ${from} → ${to}`)
    },
  }
}

/**
 * Plays `names` from the starter at `target`, in order. A step exports `why` (one line) and
 * `run(site)`. The first one that throws stops the rest: its error names it.
 * @returns {Promise<string[]>} one line per step, with what it changed
 */
export async function playSteps(dir, target, names) {
  if (names.length === 0) return []
  const folder = mkdtempSync(join(tmpdir(), 'starter-steps-'))
  const lines = []
  try {
    // The steps' shared helpers, at the target version, where a step imports them
    // (`../step-helpers.mjs`, as in the starter).
    mkdirSync(join(folder, 'steps'))
    const helpers = show(dir, target, HELPERS)
    if (helpers !== null) writeFileSync(join(folder, 'step-helpers.mjs'), helpers)
    for (const name of names) {
      const file = join(folder, 'steps', `${name}.mjs`)
      writeFileSync(file, show(dir, target, `${STEPS}${name}.mjs`) ?? '')
      const step = await import(pathToFileURL(file).href)
      if (typeof step.run !== 'function' || typeof step.why !== 'string')
        throw new Error(`Étape ${name} : « why » et « run(site) » attendus.`)
      const changes = []
      try {
        await step.run(siteFor(changes))
      } catch (error) {
        throw new Error(
          `Étape ${name} en échec : ${error instanceof Error ? error.message : String(error)}`,
        )
      }
      lines.push(
        `${name} : ${step.why}${changes.length ? ` (${changes.join(' ; ')})` : ' (rien à changer ici)'}`,
      )
    }
    return lines
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}
