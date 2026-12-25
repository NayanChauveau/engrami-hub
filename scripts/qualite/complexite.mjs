#!/usr/bin/env node
/**
 * The functions too complex to read (nœud complexite-fonctions): ESLint's `complexity` and
 * `max-depth`, with a ratchet. The site's own lint rules are not touched: this runs ESLint with
 * these two rules only, on the code without types (about 2 s for a site of 1 000 files).
 *
 *   node scripts/qualite/complexite.mjs                  every function above the limits, the
 *                                                         worst first (the architecture review)
 *   node scripts/qualite/complexite.mjs --depuis main    the ratchet of the pre-lot: in the files
 *                                                         the branch changed, a function that goes
 *                                                         above a limit, or above its value on main,
 *                                                         fails; yesterday's never block
 *   … --racine <folder>, --json <path>, --kit <repository> (where the kit is read)
 *
 * In a site, the ratchet leaves out the kit's files (scripts/qualite/kit.mjs): a `pnpm
 * starter:update` brings them already judged by the kit's own ratchet.
 *
 * Measured, 6 December 2026: a site of 3 100 functions, 82 above 15 (13 above 30, the worst 72);
 * the kit 819, 23 above 15. A complex function is split, or its branches turned into a table.
 */
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { kitFiles } from './kit.mjs'
import { absent, enterRoot, option, run, writeMeasure } from './outils.mjs'

export const LIMITS = { complexity: 15, 'max-depth': 4 }
export const ROOTS = ['src', 'mobile/src', 'packages', 'scripts']
const CODE = /\.(?:[cm]?[jt]sx?)$/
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

/**
 * @typedef {{ fichier: string, ligne: number, regle: 'complexity' | 'max-depth', nom: string, valeur: number }} Finding
 * @typedef {Finding & { avant: number | null }} Worse
 */

/**
 * ESLint's findings as functions: file, line, rule, name, value.
 * @param {{ filePath: string, messages: { ruleId: string | null, line: number, message: string }[] }[]} results
 * @param {string} root
 * @returns {Finding[]}
 */
export function functions(results, root) {
  /** @type {Finding[]} */
  const out = []
  for (const result of results)
    for (const message of result.messages) {
      if (message.ruleId !== 'complexity' && message.ruleId !== 'max-depth') continue
      const value = Number(
        /\((\d+)\)|complexity of (\d+)/.exec(message.message)?.slice(1).find(Boolean),
      )
      const name =
        message.ruleId === 'complexity'
          ? (/^(.*?) has a complexity/.exec(message.message)?.[1] ?? 'fonction')
          : 'imbrication'
      out.push({
        fichier: result.filePath.startsWith(root)
          ? result.filePath.slice(root.length + 1)
          : result.filePath,
        ligne: message.line,
        regle: message.ruleId,
        nom: name,
        valeur: value,
      })
    }
  return out.sort((a, b) => b.valeur - a.valeur || a.fichier.localeCompare(b.fichier))
}

/**
 * The ratchet: what a file has now above the limits that it did not have on main. For each rule and
 * name, the values now beyond main's (counted from the largest): a new function, or one that grew.
 * @param {Finding[]} now @param {Finding[]} before
 * @returns {Worse[]}
 */
export function worse(now, before) {
  /** @param {Finding} finding */
  const key = (finding) => `${finding.fichier} ${finding.regle} ${finding.nom}`
  /** @type {Map<string, number[]>} */
  const old = new Map()
  for (const finding of before)
    old.set(key(finding), [...(old.get(key(finding)) ?? []), finding.valeur])
  /** @type {Worse[]} */
  const out = []
  /** @type {Map<string, Finding[]>} */
  const groups = new Map()
  for (const finding of now)
    groups.set(key(finding), [...(groups.get(key(finding)) ?? []), finding])
  for (const [name, findings] of groups) {
    const was = (old.get(name) ?? []).sort((a, b) => b - a)
    findings
      .sort((a, b) => b.valeur - a.valeur)
      .forEach((finding, index) => {
        const previous = was[index]
        if (previous === undefined || finding.valeur > previous)
          out.push({ ...finding, avant: previous ?? null })
      })
  }
  return out
}

// The command line, run by the proofs in a child process.
/* node:coverage disable */
/** ESLint and its TypeScript parser: the site's own, else the kit's beside these scripts. */
function eslintOf(root) {
  for (const from of [join(root, 'package.json'), import.meta.url])
    try {
      const require = createRequire(from)
      return { ESLint: require('eslint').ESLint, parser: require('typescript-eslint').parser }
    } catch {
      // the next place
    }
  return null
}

/** An ESLint with the two rules only. */
function linter(root) {
  const found = eslintOf(root)
  if (!found) return null
  const { ESLint, parser } = found
  const rules = {
    complexity: ['warn', LIMITS.complexity],
    'max-depth': ['warn', LIMITS['max-depth']],
  }
  return new ESLint({
    cwd: root,
    overrideConfigFile: true,
    ignorePatterns: IGNORED,
    overrideConfig: [
      {
        files: ['**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}'],
        languageOptions: { parser, parserOptions: { ecmaFeatures: { jsx: true } } },
        linterOptions: { reportUnusedDisableDirectives: 'off', noInlineConfig: true },
        rules,
      },
    ],
  })
}

/**
 * The files moved since `since`, new path → old path, from `git diff -M --name-status`: a function
 * that only moved (a view handed over to the site, refonte du kit K6b) is compared with itself
 * where it was, not counted as new. 30 % alike is enough: a view moved and emptied of its logic in
 * the same update (K6a, then K6b) kept 45 % of its lines (24 December 2026, OrderStatus).
 * @param {string} nameStatus @returns {Map<string, string>}
 */
export function renamedFrom(nameStatus) {
  const moved = new Map()
  for (const line of nameStatus.split('\n')) {
    const [status, from, to] = line.split('\t')
    if (status?.startsWith('R') && from && to) moved.set(to, from)
  }
  return moved
}

async function main(argv) {
  const since = option(argv, '--depuis')
  const root = enterRoot(argv)
  const eslint = linter(root)
  if (!eslint) return absent('eslint', 'complexité des fonctions ; pnpm install', argv)
  let files = ROOTS.filter((path) => existsSync(path))
  if (since) {
    const changed = run('git', ['diff', '--name-only', '--diff-filter=AMR', since, 'HEAD']).stdout
    files = changed
      .split('\n')
      .filter(
        (path) =>
          CODE.test(path) && ROOTS.some((r) => path.startsWith(`${r}/`)) && existsSync(path),
      )
    files = (
      await Promise.all(
        files.map(async (path) => ((await eslint.isPathIgnored(path)) ? null : path)),
      )
    ).filter((path) => path !== null)
    const kit = files.length ? kitFiles(root, argv) : null
    if (kit) {
      const theirs = files.filter((path) => kit.has(path))
      if (theirs.length)
        console.log(
          `Complexité : ${theirs.length} fichier(s) du kit laissé(s) à son propre cliquet.`,
        )
      files = files.filter((path) => !kit.has(path))
    }
    if (!files.length) {
      console.log(`Complexité : aucun fichier de code du site changé depuis ${since}.`)
      return 0
    }
  }
  const now = functions(await eslint.lintFiles(files), root)
  let found = now
  if (since) {
    const before = []
    const moved = renamedFrom(
      run('git', ['diff', '-M30%', '--name-status', '--diff-filter=R', since, 'HEAD']).stdout,
    )
    for (const path of files) {
      const old = run('git', ['show', `${since}:${moved.get(path) ?? path}`])
      if (old.status !== 0) continue
      before.push(
        ...functions(await eslint.lintText(old.stdout, { filePath: join(root, path) }), root),
      )
    }
    found = worse(now, before)
  }
  writeMeasure(option(argv, '--json'), {
    outil: 'complexite',
    ok: found.length === 0 || !since,
    chiffres: {
      au_dessus: now.length,
      au_dessus_de_30: now.filter((f) => f.regle === 'complexity' && f.valeur > 30).length,
      pire: Math.max(0, ...now.filter((f) => f.regle === 'complexity').map((f) => f.valeur)),
      ...(since ? { nouvelles: found.length } : {}),
    },
    constats: now,
  })
  if (since) {
    for (const f of found)
      console.error(
        `✗ ${f.fichier}:${f.ligne} ${f.nom} : ${f.regle === 'complexity' ? 'complexité' : 'imbrication'} ${f.valeur}${f.avant === null ? '' : ` (${f.avant} sur ${since})`}, limite ${LIMITS[f.regle]}`,
      )
    if (found.length) {
      console.error(
        `\n${found.length} fonction(s) plus complexe(s) qu'avant. La découper, ou changer ses branches en table ; une fonction déjà trop complexe ne doit pas l'être davantage.`,
      )
      return 1
    }
    console.log(
      `Complexité : rien de plus complexe depuis ${since} (${files.length} fichier(s) relus).`,
    )
    return 0
  }
  for (const f of now.slice(0, 10)) console.log(`! ${f.fichier}:${f.ligne} ${f.nom} : ${f.valeur}`)
  console.log(
    `Complexité : ${now.length} fonction(s) au-dessus des limites (complexité ${LIMITS.complexity}, imbrication ${LIMITS['max-depth']}), au rapport de la revue d'architecture.`,
  )
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exit(await main(process.argv.slice(2)))
/* node:coverage enable */
