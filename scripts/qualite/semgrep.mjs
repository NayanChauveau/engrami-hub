#!/usr/bin/env node
/**
 * Semgrep: security rules OWASP, TypeScript, React, Node (nœud semgrep-securite).
 *
 *   node scripts/qualite/semgrep.mjs                  all the code (the audits; about 90 s)
 *   node scripts/qualite/semgrep.mjs --depuis main    only the code files the branch changed
 *                                                      (the pre-lot; about 4 s)
 *   … --json <path>                                    the measure, for `pnpm audits`
 *
 * An ERROR finding fails (injection, weak crypto, eval…); WARNING and INFO are said, and go to the
 * security audit's report. A finding accepted on purpose is marked on its line:
 * `// nosemgrep: <rule> — <why>`. The rules come from Semgrep's registry (network); metrics off.
 * First finding, 5 December 2026: AES-GCM opened without authTagLength (tax-id-cipher.ts).
 */
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { absent, enterRoot, option, run, versionOf, writeMeasure } from './outils.mjs'

export const RULESETS = ['p/owasp-top-ten', 'p/typescript', 'p/react', 'p/nodejs', 'p/javascript']
/** Where the code is (those that exist). */
export const ROOTS = ['src', 'mobile/src', 'packages', 'scripts']
const CODE = /\.(?:[cm]?[jt]sx?)$/

/**
 * The branch's code files under the roots (deleted ones left out).
 * @param {string[]} changed @param {(path: string) => boolean} exists
 */
export const targets = (changed, exists) =>
  [...new Set(changed)]
    .filter((path) => CODE.test(path) && ROOTS.some((root) => path.startsWith(`${root}/`)))
    .filter(exists)
    .sort()

/**
 * The findings, the blocking ones first.
 * @param {{ results?: { check_id: string, path: string, start: { line: number }, extra: { severity: string, message: string } }[] }} report
 */
export const findings = (report) =>
  (report.results ?? [])
    .map((result) => ({
      regle: result.check_id.split('.').at(-1) ?? result.check_id,
      id: result.check_id,
      fichier: result.path,
      ligne: result.start.line,
      gravite: result.extra.severity,
      message: result.extra.message.split('\n')[0] ?? '',
    }))
    .sort(
      (a, b) =>
        Number(b.gravite === 'ERROR') - Number(a.gravite === 'ERROR') ||
        a.fichier.localeCompare(b.fichier),
    )

// The command line, run by the proofs in a child process.
/* node:coverage disable */
function main(argv) {
  const since = option(argv, '--depuis')
  enterRoot(argv)
  if (!versionOf('semgrep'))
    return absent('semgrep', 'règles de sécurité OWASP et TypeScript', argv)
  let paths = ROOTS.filter((root) => existsSync(root))
  if (since) {
    const diff = run('git', ['diff', '--name-only', since, 'HEAD'])
    paths = targets(diff.stdout.split('\n').filter(Boolean), existsSync)
    if (!paths.length) {
      console.log(`Semgrep : aucun fichier de code changé depuis ${since}.`)
      return 0
    }
  }
  const done = run(
    'semgrep',
    [
      'scan',
      '--metrics=off',
      '--quiet',
      '--json',
      ...RULESETS.flatMap((set) => ['--config', set]),
      ...paths,
    ],
    { env: { ...process.env, SEMGREP_SEND_METRICS: 'off' } },
  )
  // 0: done (findings are in the report); anything else is semgrep failing (network, rules).
  if (done.status !== 0 && done.status !== 1) {
    console.error(
      `semgrep a échoué (${String(done.status)}) : ${done.stderr.trim().split('\n').slice(-3).join(' ')}`,
    )
    return 2
  }
  const report = JSON.parse(done.stdout || '{}')
  const found = findings(report)
  const blocking = found.filter((finding) => finding.gravite === 'ERROR')
  writeMeasure(option(argv, '--json'), {
    outil: 'semgrep',
    ok: blocking.length === 0,
    chiffres: {
      bloquants: blocking.length,
      autres: found.length - blocking.length,
      fichiers: report.paths?.scanned?.length ?? paths.length,
    },
    constats: found,
  })
  for (const finding of found)
    console[finding.gravite === 'ERROR' ? 'error' : 'log'](
      `${finding.gravite === 'ERROR' ? '✗' : '!'} ${finding.fichier}:${finding.ligne} ${finding.regle} : ${finding.message}`,
    )
  if (blocking.length) {
    console.error(
      `\n${blocking.length} constat(s) bloquant(s). Corriger, ou accepter sur sa ligne : // nosemgrep: <règle> — <pourquoi>.`,
    )
    return 1
  }
  console.log(`Semgrep : aucun constat bloquant (${found.length} à relire au rapport).`)
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exit(main(process.argv.slice(2)))
/* node:coverage enable */
