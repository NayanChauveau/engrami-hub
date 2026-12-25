/**
 * What every quality tool shares (scripts/qualite): finding a program, saying how to install it
 * when it is missing (never installing it), running it, and writing a measure for `pnpm audits`.
 *
 * Règle du porteur, 5 décembre 2026 : « tout ce qui est automatisable sans IA, on le fait ». Each
 * tool is deterministic, says all its findings, and keeps a ratchet on what existed before it
 * (the debt of yesterday never blocks; nothing new gets in). Standard library only.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The folder the tool was started from: `--json` is relative to it, even after `--racine`. */
const START = process.cwd()

/** How to install each program on the machine (Homebrew) and where CI gets it. */
export const INSTALL = {
  gitleaks: 'brew install gitleaks',
  'osv-scanner': 'brew install osv-scanner',
  semgrep: 'brew install semgrep',
  docker: 'Docker Desktop',
}

/**
 * The program's version, or null when it is missing.
 * @param {string} program
 * @param {(command: string, args: string[], options: object) => { status: number | null, stdout: string, error?: Error }} [run]
 */
export function versionOf(program, run = spawnSync) {
  const done = run(program, ['--version'], { encoding: 'utf8' })
  if (done.error || done.status !== 0) return null
  return String(done.stdout).trim().split('\n')[0] ?? ''
}

/** The message when a program is missing: what it is for and how to install it. */
export const missing = (program, purpose) =>
  `${program} absent (${purpose}). L'installer : ${INSTALL[program] ?? program}. Rien n'est installé par ce script.`

/**
 * A program the kit brings as a dependency (squawk, jscpd): the site's node_modules, else the
 * kit's beside these scripts (measuring another site with --racine).
 * @param {string} root @param {string} name
 */
export function localProgram(root, name) {
  const here = dirname(fileURLToPath(import.meta.url))
  return [join(root, 'node_modules/.bin', name), join(here, '../../node_modules/.bin', name)].find(
    (path) => existsSync(path),
  )
}

/**
 * Runs a program, its output kept (large reports allowed).
 * @param {string} program @param {string[]} args @param {{ cwd?: string, env?: NodeJS.ProcessEnv }} [options]
 */
export const run = (program, args, options = {}) =>
  spawnSync(program, args, {
    cwd: options.cwd ?? process.cwd(),
    env: options.env ?? process.env,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })

/**
 * Writes a tool's measure for the audits' report (`--json <path>`): its name, whether it passes,
 * its counts, its findings.
 * @param {string | undefined} path
 * @param {{ outil: string, ok: boolean, chiffres: Record<string, number>, constats: unknown[] }} measure
 */
export function writeMeasure(path, measure) {
  if (!path) return
  const file = resolve(START, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(measure, null, 2)}\n`)
}

/**
 * Where the tool works: `--racine <folder>` (another site's folder, measured from the kit's
 * scripts without copying them), else the current folder. The process moves there.
 * @param {string[]} argv
 */
export function enterRoot(argv) {
  const root = option(argv, '--racine')
  if (root) process.chdir(root)
  return process.cwd()
}

/**
 * A program is missing. In the pre-lot (`--depuis`), a machine without it must not fail: a clear
 * warning and 0. Elsewhere (the audits), 2 and how to install it.
 * @param {string} program @param {string} purpose @param {string[]} argv
 */
export function absent(program, purpose, argv) {
  if (option(argv, '--depuis')) {
    console.warn(`! ${missing(program, purpose)} Contrôle sauté.`)
    return 0
  }
  console.error(missing(program, purpose))
  return 2
}

/** The value after a flag (`--json path`), or undefined. */
export function option(argv, flag) {
  const index = argv.indexOf(flag)
  return index >= 0 ? argv[index + 1] : undefined
}

/**
 * The day in Paris (AAAA-MM-JJ): the audits' report and the release that requires it name the
 * same day, whatever the machine's time zone.
 * @param {Date} now
 */
export const parisDay = (now) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)

/** The usage lines every tool understands besides its own. */
export const COMMON_OPTIONS = '--racine <dossier> (un autre site), --json <fichier> (la mesure)'
