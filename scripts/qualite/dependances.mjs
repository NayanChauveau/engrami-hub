#!/usr/bin/env node
/**
 * osv-scanner: known flaws of the libraries, a second opinion beside Trivy (nœud osv-dependances).
 * The two read different databases on different days: on 5 December 2026, osv-scanner saw
 * cross-spawn 7.1.0 (GHSA-w3gc-668g-rf8f, 8.1) that the machine's Trivy did not.
 *
 *   node scripts/qualite/dependances.mjs                  every lockfile: fails on a HIGH or
 *                                                          CRITICAL flaw that has a fix (audits)
 *   node scripts/qualite/dependances.mjs --depuis main    the ratchet of the pre-lot: only the
 *                                                          flaws the branch brings (absent from
 *                                                          main's lockfile); nothing to do when
 *                                                          the branch leaves the lockfile alone
 *   … --json <path>                                        the measure, for `pnpm audits`
 *
 * A flaw accepted on purpose goes into osv-scanner.toml ([[IgnoredVulns]], `reason` and
 * `ignoreUntil`): osv-scanner reads it itself, and the date makes it come back.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { absent, enterRoot, option, run, versionOf, writeMeasure } from './outils.mjs'

export const LOCKFILES = ['pnpm-lock.yaml']
/** CVSS from which a flaw blocks: HIGH and CRITICAL, the floor Trivy keeps too. */
export const BLOCKING = 7

/**
 * @typedef {{ paquet: string, id: string, score: number, corrige: string[], resume: string }} Flaw
 */

/**
 * Each flaw of an osv-scanner report: package, id, score, the versions that fix it.
 * @param {any} report osv-scanner's JSON
 * @returns {Flaw[]}
 */
export function flaws(report) {
  /** @type {Flaw[]} */
  const out = []
  for (const result of report.results ?? [])
    for (const pkg of result.packages ?? []) {
      const score = new Map()
      for (const group of pkg.groups ?? [])
        for (const id of group.ids ?? []) score.set(id, Number(group.max_severity) || 0)
      for (const vuln of pkg.vulnerabilities ?? []) {
        const fixed = (vuln.affected ?? []).flatMap((affected) =>
          (affected.ranges ?? []).flatMap((range) =>
            (range.events ?? []).filter((event) => event.fixed).map((event) => event.fixed),
          ),
        )
        out.push({
          paquet: `${pkg.package.name}@${pkg.package.version}`,
          id: vuln.id,
          score: score.get(vuln.id) ?? 0,
          corrige: [...new Set(fixed)],
          resume: vuln.summary ?? '',
        })
      }
    }
  return out.sort((a, b) => b.score - a.score || a.paquet.localeCompare(b.paquet))
}

/**
 * The flaws that block: HIGH or CRITICAL, with a version that fixes them.
 * @param {Flaw[]} all
 */
export const blocking = (all) => all.filter((flaw) => flaw.score >= BLOCKING && flaw.corrige.length)

/**
 * The flaws of `now` that `before` did not have (same package and version, same id).
 * @param {Flaw[]} now @param {Flaw[]} before
 */
export const added = (now, before) => {
  const known = new Set(before.map((flaw) => `${flaw.paquet} ${flaw.id}`))
  return now.filter((flaw) => !known.has(`${flaw.paquet} ${flaw.id}`))
}

// The command line, run by the proofs in a child process.
/* node:coverage disable */
/** osv-scanner on one lockfile, its flaws. */
function scan(lockfile) {
  const config = existsSync('osv-scanner.toml') ? ['--config', 'osv-scanner.toml'] : []
  const done = run('osv-scanner', ['scan', 'source', '--format', 'json', ...config, '-L', lockfile])
  // 0: nothing found, 1: flaws found; anything else is the tool failing (network, parsing).
  if (done.status !== 0 && done.status !== 1)
    throw new Error(
      `osv-scanner a échoué (${String(done.status)}) : ${done.stderr.trim().split('\n').slice(-3).join(' ')}`,
    )
  return flaws(JSON.parse(done.stdout || '{}'))
}

/** A lockfile as main has it, in a temporary folder (its name kept: osv-scanner reads it). */
function lockfileAt(ref, lockfile, work) {
  const path = join(work, ref.replaceAll('/', '-'), lockfile)
  execFileSync('mkdir', ['-p', join(path, '..')])
  try {
    writeFileSync(
      path,
      execFileSync('git', ['show', `${ref}:${lockfile}`], { maxBuffer: 256 * 1024 * 1024 }),
    )
    return path
  } catch {
    return null
  }
}

function main(argv) {
  const since = option(argv, '--depuis')
  enterRoot(argv)
  if (!versionOf('osv-scanner'))
    return absent('osv-scanner', 'failles connues des bibliothèques', argv)
  const work = mkdtempSync(join(tmpdir(), 'osv-'))
  try {
    const lockfiles = LOCKFILES.filter((lockfile) => existsSync(lockfile))
    const changed = since
      ? lockfiles.filter((lockfile) => {
          try {
            execFileSync('git', ['diff', '--quiet', since, 'HEAD', '--', lockfile])
            return false
          } catch {
            return true
          }
        })
      : lockfiles
    if (since && !changed.length) {
      console.log(`Dépendances : lockfile inchangé depuis ${since}, rien de nouveau.`)
      return 0
    }
    const all = changed.flatMap(scan)
    const before = since
      ? changed.flatMap((lockfile) => {
          const old = lockfileAt(since, lockfile, work)
          return old ? scan(old) : []
        })
      : []
    const found = blocking(since ? added(all, before) : all)
    writeMeasure(option(argv, '--json'), {
      outil: 'osv-scanner',
      ok: found.length === 0,
      chiffres: {
        failles: all.length,
        bloquantes: blocking(all).length,
        paquets: new Set(all.map((flaw) => flaw.paquet)).size,
      },
      constats: all,
    })
    for (const flaw of found)
      console.error(
        `✗ ${flaw.paquet} ${flaw.id} (${flaw.score}) corrigée en ${flaw.corrige.join(' ou ')} : ${flaw.resume}`,
      )
    const others = all.length - blocking(all).length
    if (found.length) {
      console.error(
        `\n${found.length} faille(s) haute(s) ou critique(s) ${since ? `apportée(s) depuis ${since}` : 'avec un correctif'}. Monter la version (overrides de pnpm-workspace.yaml), ou l'accepter par écrit dans osv-scanner.toml (reason, ignoreUntil).`,
      )
      return 1
    }
    console.log(
      `Dépendances : aucune faille haute ou critique ${since ? `apportée depuis ${since}` : 'avec un correctif'} (${others} moyenne(s) ou basse(s), au rapport des audits).`,
    )
    return 0
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    process.exit(main(process.argv.slice(2)))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(2)
  }
}
/* node:coverage enable */
