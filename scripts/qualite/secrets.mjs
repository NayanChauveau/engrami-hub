#!/usr/bin/env node
/**
 * gitleaks: no secret in the code nor in git's history (nœud gitleaks-secrets).
 *
 *   node scripts/qualite/secrets.mjs                   all of git's history (the audits; ~4 s)
 *   node scripts/qualite/secrets.mjs --depuis main     only the commits since main (the pre-lot,
 *                                                       whose folder holds the session's work as a
 *                                                       commit: changes not committed included)
 *   … --json <path>                                     the measure, for `pnpm audits`
 *
 * Trivy (scripts/security-scan.mjs) already looks for secrets in the files as they are; gitleaks
 * adds git's history, where a secret removed from the code stays readable forever.
 *
 * What is accepted: a line marked `gitleaks:allow` (a fake value in a test, said where it is) and,
 * for the history that cannot change, `.gitleaksignore` (one fingerprint a line, the reason in a
 * comment above). The secret itself is never printed (--redact).
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { absent, enterRoot, option, run, versionOf, writeMeasure } from './outils.mjs'

/**
 * gitleaks' arguments.
 * @param {{ since?: string, report: string }} options
 */
export function gitleaksArgs({ since, report }) {
  return [
    'git',
    '--no-banner',
    '--redact',
    '--log-level',
    'error',
    '--exit-code',
    '0',
    '--report-format',
    'json',
    '--report-path',
    report,
    ...(since ? ['--log-opts', `${since}..HEAD`] : []),
    '.',
  ]
}

/**
 * The findings, without the secret: where, which rule, which commit.
 * @param {{ RuleID: string, File: string, StartLine: number, Commit: string, Fingerprint: string }[]} report
 */
export const findings = (report) =>
  report.map((leak) => ({
    regle: leak.RuleID,
    fichier: leak.File,
    ligne: leak.StartLine,
    commit: leak.Commit.slice(0, 7),
    empreinte: leak.Fingerprint,
  }))

/**
 * The entries of .gitleaksignore that have no reason (a comment just above, or above a block).
 * @param {string} text
 */
export function entriesWithoutReason(text) {
  const out = []
  let reason = false
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line === '') reason = false
    else if (line.startsWith('#')) reason ||= line.replace(/^#+/, '').trim() !== ''
    else if (!reason) out.push(line)
  }
  return out
}

// The command line, run by the proofs in a child process.
/* node:coverage disable */
function main(argv) {
  const since = option(argv, '--depuis')
  enterRoot(argv)
  if (!versionOf('gitleaks'))
    return absent('gitleaks', 'secrets dans le code et l’historique git', argv)
  let ignore = ''
  try {
    ignore = readFileSync('.gitleaksignore', 'utf8')
  } catch {
    // No exception: fine.
  }
  const unexplained = entriesWithoutReason(ignore)
  const work = mkdtempSync(join(tmpdir(), 'gitleaks-'))
  try {
    const report = join(work, 'rapport.json')
    const done = run('gitleaks', gitleaksArgs({ since, report }))
    if (done.status !== 0) {
      console.error(`gitleaks a échoué : ${`${done.stdout}${done.stderr}`.trim()}`)
      return 2
    }
    const found = findings(JSON.parse(readFileSync(report, 'utf8') || '[]'))
    const ok = found.length === 0 && unexplained.length === 0
    writeMeasure(option(argv, '--json'), {
      outil: 'gitleaks',
      ok,
      chiffres: {
        secrets: found.length,
        exceptions: ignore.split('\n').filter((l) => /^[0-9a-f]{7,}:/.test(l)).length,
      },
      constats: found,
    })
    for (const leak of found)
      console.error(
        `✗ ${leak.fichier}:${leak.ligne} ${leak.regle} (commit ${leak.commit}) — empreinte ${leak.empreinte}`,
      )
    for (const entry of unexplained)
      console.error(`✗ .gitleaksignore : « ${entry} » sans raison au-dessus`)
    if (found.length)
      console.error(
        [
          '',
          `${found.length} secret(s) possible(s)${since ? ` depuis ${since}` : ' dans l’historique'}.`,
          'Un vrai secret : le retirer, le changer chez le service (il reste lisible dans l’historique), le ranger dans les secrets GitHub ou EAS.',
          'Une fausse valeur de test : ajouter « gitleaks:allow » en commentaire sur sa ligne.',
        ].join('\n'),
      )
    if (ok) console.log(`Secrets : aucun${since ? ` depuis ${since}` : ' dans l’historique'}.`)
    return ok ? 0 : 1
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exit(main(process.argv.slice(2)))
/* node:coverage enable */
