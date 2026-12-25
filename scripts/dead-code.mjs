#!/usr/bin/env node
// Dead code as a ratchet: what knip (knip.config.ts) finds unused (files, exports, types,
// dependencies…) is frozen in dead-code.json, per site. Nothing new gets in, and the stock only
// goes down: a finding missing from the list fails, and so does a listed one that is gone (the
// list follows, with --ecrire). Without dead-code.json, the check is off (the starter's default).
//   node scripts/dead-code.mjs                  check the whole repository (pnpm test, static group)
//   node scripts/dead-code.mjs --espace mobile  check one workspace only (its own `check`)
//   node scripts/dead-code.mjs --ecrire         take out of the list what is no longer dead
//   node scripts/dead-code.mjs --geler          write the list a first time (refused if it exists)
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const LIST = 'dead-code.json'

/** Whether the check is on for this repository: it has its list. */
export const enabled = (root) => existsSync(join(root, LIST))

/**
 * knip's JSON report as sorted keys per kind of issue: `file` for an unused file, `file › name`
 * for anything else (export, type, dependency…; `a|b` for duplicate exports).
 * @param {{ issues: Record<string, unknown>[] }} report
 * @returns {Record<string, string[]>}
 */
export function findingsOf(report) {
  /** @type {Record<string, Set<string>>} */
  const kinds = {}
  for (const issue of report.issues) {
    const file = String(issue['file'])
    for (const [kind, items] of Object.entries(issue)) {
      if (!Array.isArray(items) || items.length === 0) continue
      for (const item of items) {
        const name = Array.isArray(item)
          ? item.map((part) => part.name).join('|')
          : [item.namespace ?? item.parentSymbol, item.name].filter(Boolean).join('.')
        ;(kinds[kind] ??= new Set()).add(kind === 'files' ? file : `${file} › ${name}`)
      }
    }
  }
  return Object.fromEntries(
    Object.keys(kinds)
      .sort()
      .map((kind) => [kind, [...kinds[kind]].sort()]),
  )
}

const inSpace = (space) => (key) => !space || key.startsWith(`${space}/`)

/**
 * What the ratchet refuses: `added` (dead code missing from the list) and `gone` (listed, no
 * longer dead), each as `kind: key`; within one workspace's folder when `space` is given.
 * @param {Record<string, string[]>} listed @param {Record<string, string[]>} found @param {string} [space]
 */
export function problems(listed, found, space) {
  const flat = (findings) =>
    Object.entries(findings).flatMap(([kind, keys]) =>
      keys.filter(inSpace(space)).map((key) => `${kind}: ${key}`),
    )
  const before = new Set(flat(listed))
  const now = new Set(flat(found))
  return {
    added: [...now].filter((entry) => !before.has(entry)),
    gone: [...before].filter((entry) => !now.has(entry)),
  }
}

/** The list without what is no longer dead; never with anything new. */
export function lowered(listed, found) {
  return Object.fromEntries(
    Object.entries(listed)
      .map(([kind, keys]) => [kind, keys.filter((key) => (found[kind] ?? []).includes(key))])
      .filter(([, keys]) => keys.length > 0),
  )
}

/** Runs knip in `root` (its own knip config) and returns its findings. */
export function measure(root, space) {
  const knip = join(here, '..', 'node_modules', '.bin', 'knip')
  const args = ['--reporter', 'json', '--no-progress', '--no-exit-code']
  if (space) args.push('--workspace', space)
  const output = execFileSync(knip, args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  return findingsOf(JSON.parse(output))
}

/**
 * The check: the messages to print, and whether it passed.
 * @param {{ root: string, space?: string }} options
 */
export function check({ root, space }) {
  if (!enabled(root))
    return { ok: true, lines: [`Code mort : pas de ${LIST}, vérification éteinte.`] }
  const listed = JSON.parse(readFileSync(join(root, LIST), 'utf8'))
  const { added, gone } = problems(listed, measure(root, space), space)
  const total = Object.values(listed).flat().filter(inSpace(space)).length
  return {
    ok: added.length + gone.length === 0,
    lines: [
      ...added.map(
        (entry) => `✗ nouveau code mort : ${entry} (le supprimer, ou dire à knip qui l'utilise)`,
      ),
      ...gone.map((entry) => `✗ ${entry} n'est plus mort : le retirer de ${LIST} (--ecrire)`),
      `Code mort${space ? ` (${space})` : ''} : ${String(total)} constats gelés dans ${LIST}, ${String(added.length)} nouveaux, ${String(gone.length)} partis.`,
    ],
  }
}

/* c8 ignore start: the command line */
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2)
  const root = join(here, '..')
  const space = argv.includes('--espace') ? argv[argv.indexOf('--espace') + 1] : undefined
  if (argv.includes('--geler')) {
    if (enabled(root)) {
      console.error(`${LIST} existe déjà : le stock ne fait que baisser (--ecrire).`)
      process.exit(1)
    }
    const found = measure(root)
    writeFileSync(join(root, LIST), `${JSON.stringify(found, null, 2)}\n`)
    console.log(`${LIST} : ${String(Object.values(found).flat().length)} constats gelés.`)
  } else if (argv.includes('--ecrire')) {
    const listed = JSON.parse(readFileSync(join(root, LIST), 'utf8'))
    const found = measure(root)
    const { added } = problems(listed, found)
    for (const entry of added) console.error(`✗ nouveau code mort : ${entry}`)
    if (added.length > 0) {
      console.error('Le nouveau code mort ne s’ajoute pas à la liste : le supprimer.')
      process.exit(1)
    }
    const next = lowered(listed, found)
    writeFileSync(join(root, LIST), `${JSON.stringify(next, null, 2)}\n`)
    console.log(`${LIST} : ${String(Object.values(next).flat().length)} constats.`)
  } else {
    const { ok, lines } = check({ root, ...(space ? { space } : {}) })
    for (const line of lines) (ok ? console.log : console.error)(line)
    if (!ok) process.exit(1)
  }
}
/* c8 ignore stop */
