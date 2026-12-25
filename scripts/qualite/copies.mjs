#!/usr/bin/env node
/**
 * jscpd: the code copied and pasted (nœud jscpd-code-copie).
 *
 *   node scripts/qualite/copies.mjs                  every clone, the biggest first (the audits)
 *   node scripts/qualite/copies.mjs --depuis main    the ratchet of the pre-lot: a clone main does
 *                                                     not have fails (jscpd scans main's tree with
 *                                                     the same settings, --baseline-from-ref);
 *                                                     yesterday's copies never block
 *   … --racine <folder>, --json <path>, --kit <repository> (where the kit is read)
 *
 * In a site, a new clone between two of the kit's files is the kit's (scripts/qualite/kit.mjs):
 * its own ratchet judged it. A site's file copying a kit's file stays the site's.
 *
 * Measured on a site, 6 December 2026: 805 files in 0.2 s (1.7 s against main), 92 clones,
 * 1 539 lines (1.7 %), the largest being a 131-line error scrubber and an 83-line signature
 * computed twice. A copy meant on purpose (a generated file, a kit file copied in a site's own
 * package until the kit shares it) goes into IGNORED or is factored out.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { kitFiles } from './kit.mjs'
import { absent, enterRoot, localProgram, option, run, writeMeasure } from './outils.mjs'

export const ROOTS = ['src', 'mobile/src', 'packages', 'scripts']
/** Generated, tested or shown code: copying there is no debt. */
export const IGNORED = [
  '**/node_modules/**',
  '**/*.generated.ts',
  '**/payload-types.ts',
  '**/migrations/**',
  '**/importMap.js',
  '**/*.test.ts',
  '**/*.test.tsx',
  '**/__tests__/**',
  '**/*.stories.tsx',
]
/** Below this, a repeated import list or a props type: noise. */
export const MIN_TOKENS = 70

/**
 * jscpd's arguments.
 * @param {{ roots: string[], output: string, since?: string }} options
 */
export const jscpdArgs = ({ roots, output, since }) => [
  '--silent',
  '--absolute',
  '--reporters',
  'json',
  '--output',
  output,
  '--format',
  'typescript,tsx,javascript',
  '--min-tokens',
  String(MIN_TOKENS),
  '--ignore',
  IGNORED.join(','),
  ...(since ? ['--baseline-from-ref', since] : []),
  ...roots,
]

/**
 * The clones, the biggest first, paths from the root.
 * @param {{ duplicates?: { lines: number, isNew?: boolean, firstFile: { name: string, start: number }, secondFile: { name: string, start: number } }[] }} report
 * @param {string} root
 */
export const clones = (report, root) =>
  (report.duplicates ?? [])
    .map((clone) => ({
      lignes: clone.lines,
      nouveau: clone.isNew === true,
      a: `${relative(root, clone.firstFile.name)}:${clone.firstFile.start}`,
      b: `${relative(root, clone.secondFile.name)}:${clone.secondFile.start}`,
    }))
    .sort((x, y) => y.lignes - x.lignes || x.a.localeCompare(y.a))

/**
 * Whether a clone lies wholly in the kit's files (its two sides), so the kit judges it.
 * @param {{ a: string, b: string }} clone @param {Set<string>} kit
 */
export const inKit = (clone, kit) =>
  [clone.a, clone.b].every((side) => kit.has(side.slice(0, side.lastIndexOf(':'))))

// The command line, run by the proofs in a child process.
/* node:coverage disable */
function main(argv) {
  const since = option(argv, '--depuis')
  const root = enterRoot(argv)
  const program = localProgram(root, 'jscpd')
  if (!program) return absent('jscpd', 'code copié ; pnpm install', argv)
  const roots = ROOTS.filter((path) => existsSync(path))
  const work = mkdtempSync(join(tmpdir(), 'jscpd-'))
  try {
    const done = run(program, jscpdArgs({ roots, output: work, since }))
    if (done.status !== 0) {
      console.error(
        `jscpd a échoué (${String(done.status)}) : ${`${done.stdout}${done.stderr}`.trim()}`,
      )
      return 2
    }
    const report = JSON.parse(readFileSync(join(work, 'jscpd-report.json'), 'utf8'))
    const all = clones(report, root)
    let added = all.filter((clone) => clone.nouveau)
    const kit = since && added.length ? kitFiles(root, argv) : null
    if (kit) {
      const theirs = added.filter((clone) => inKit(clone, kit))
      if (theirs.length)
        console.log(
          `Code copié : ${theirs.length} copie(s) du kit laissée(s) à son propre cliquet.`,
        )
      added = added.filter((clone) => !inKit(clone, kit))
    }
    const total = report.statistics?.total ?? {}
    writeMeasure(option(argv, '--json'), {
      outil: 'jscpd',
      ok: added.length === 0,
      chiffres: {
        clones: total.clones ?? all.length,
        lignes: total.duplicatedLines ?? 0,
        pourcentage: Math.round((total.percentage ?? 0) * 100) / 100,
        nouveaux: added.length,
      },
      constats: all,
    })
    if (since && added.length) {
      for (const clone of added) console.error(`✗ ${clone.lignes} lignes : ${clone.a} = ${clone.b}`)
      console.error(
        `\n${added.length} copie(s) nouvelle(s) depuis ${since}. Mettre le code en commun (une fonction, un composant), ou garder une seule version.`,
      )
      return 1
    }
    if (!since)
      for (const clone of all.slice(0, 10))
        console.log(`! ${clone.lignes} lignes : ${clone.a} = ${clone.b}`)
    console.log(
      `Code copié : ${total.clones ?? all.length} clone(s), ${total.duplicatedLines ?? 0} lignes (${(total.percentage ?? 0).toFixed(2)} %)${since ? `, aucun nouveau depuis ${since}` : ''}.`,
    )
    return 0
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exit(main(process.argv.slice(2)))
/* node:coverage enable */
