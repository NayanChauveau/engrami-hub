#!/usr/bin/env node
/**
 * The tables that only grow: neither purged nor kept on purpose (pnpm audits). The release's
 * performance audit listed them by hand (8 décembre 2026 : push_messages, message_deliveries).
 * Every table that grows chooses its side: a purge in the code, or a reason to keep it.
 *
 *   node scripts/qualite/conservation.mjs [--racine <dossier>] [--json <fichier>]
 *
 * The tables: the latest Payload snapshot (src/migrations/*.json), without the rows of another
 * table (arrays, locales, relations: a `_parent_id` column or a `_locales`/`_rels` name), without
 * the globals (one row, `GlobalConfig` in the code) and Payload's own tables. Purged: a table the
 * code deletes from (`payload.delete`, a helper's `remove('slug', …)`,
 * Kysely's `deleteFrom`, SQL `DELETE FROM`) in a file that compares a date (`less_than`,
 * `before(`, `lt(`, `<`): a purge by age. The test-data purge (purge-test-data) does not count.
 * Kept on purpose: KIT_KEPT for the kit's tables, the site's in audits.site.json:
 * { "conservation": { "gardees": { "money-movements": "journal de l'argent, dix ans" } } }.
 *
 * Reads only, never blocks: the list goes to the release's audit.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { snake, MIGRATIONS } from './index-base.mjs'
import { enterRoot, option, writeMeasure } from './outils.mjs'

/** The kit's tables kept on purpose, each with its reason (by table name). */
export const KIT_KEPT = {
  users: 'comptes de l’administration',
  media: 'contenu du site',
  legal_pages: 'contenu du site',
  delivery_countries: 'réglage du site',
  orders: 'pièces comptables, gardées dix ans (un site peut purger celles jamais payées)',
  notification_preferences:
    'choix de chaque personne, une ligne par compte ou adresse, réécrite à chaque choix, sans date',
  totp_attempts:
    'essais de code à deux facteurs : une ligne par administrateur, sans date, effacée avec son compte',
}

/**
 * The tables that count: rows of their own, not a global's, not Payload's.
 * @param {any} snapshot @param {Set<string>} globals table names
 */
export function ownTables(snapshot, globals) {
  return Object.values(snapshot?.tables ?? {})
    .filter(
      (table) =>
        !('_parent_id' in (table.columns ?? {})) &&
        !/_(locales|rels)$/.test(table.name) &&
        !table.name.startsWith('payload_') &&
        !globals.has(table.name),
    )
    .map((table) => table.name)
    .sort()
}

/**
 * The global's tables: the slug after each `GlobalConfig` of the code.
 * @param {{ path: string, text: string }[]} files
 * @returns {Set<string>}
 */
export function globalTables(files) {
  /** @type {Map<string, string>} a slug written as a constant (`slug: REVIEW_ACCOUNT_SLUG`) */
  const constants = new Map()
  for (const file of files)
    for (const match of file.text.matchAll(/\bconst\s+([A-Z][A-Z0-9_]*)\s*=\s*['"]([\w-]+)['"]/g))
      constants.set(match[1] ?? '', match[2] ?? '')
  const names = new Set()
  for (const file of files)
    for (const match of file.text.matchAll(
      /GlobalConfig\b[\s\S]{0,600}?\bslug\s*:\s*(?:['"]([\w-]+)['"]|([A-Z][A-Z0-9_]*))/g,
    )) {
      const slug = match[1] ?? constants.get(match[2] ?? '')
      if (slug) names.add(snake(slug))
    }
  return names
}

const AGE = /\bless_than(_equal)?\b|\bbefore\(|\blt\(|\blte\(|\bolderThan|<\s*now\(\)|\bcutoff\b/
const TEST_PURGE = /purge-test-data/

/**
 * The tables the code purges by age.
 * @param {{ path: string, text: string }[]} files
 * @returns {Set<string>}
 */
export function purgedTables(files) {
  const names = new Set()
  for (const file of files) {
    if (TEST_PURGE.test(file.path) || !AGE.test(file.text)) continue
    const deletes = [
      ...file.text.matchAll(/\.delete\(\{[^}]*?\bcollection\s*:\s*['"]([\w-]+)['"]/g),
      ...file.text.matchAll(/\b(?:remove|purge|delete)\w*\(\s*['"]([\w-]+)['"]\s*,/gi),
      ...file.text.matchAll(/\bdeleteFrom\(\s*['"]([\w-]+)['"]/g),
      ...file.text.matchAll(/DELETE\s+FROM\s+"?(\w+)"?/gi),
    ]
    for (const match of deletes) names.add(snake(match[1] ?? ''))
  }
  return names
}

/**
 * @param {string[]} tables @param {Set<string>} purged
 * @param {Record<string, string>} kept by table name or by slug
 */
export function unmanaged(tables, purged, kept) {
  const keptTables = new Set(Object.keys(kept).map(snake))
  return tables.filter((table) => !purged.has(table) && !keptTables.has(table))
}

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (name === 'node_modules' || name.startsWith('.')) return []
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

// The command line, run by the audits in a child process.
/* node:coverage disable */
function main(argv) {
  enterRoot(argv)
  const latest = (existsSync(MIGRATIONS) ? readdirSync(MIGRATIONS) : [])
    .filter((name) => /^\d.*\.json$/.test(name))
    .sort()
    .at(-1)
  if (!latest) {
    console.log(`Aucun instantané de schéma dans ${MIGRATIONS} : rien à mesurer.`)
    writeMeasure(option(argv, '--json'), {
      outil: 'conservation',
      ok: true,
      chiffres: {},
      constats: [],
    })
    return 0
  }
  const snapshot = JSON.parse(readFileSync(join(MIGRATIONS, latest), 'utf8'))
  const files = walk('src')
    .filter((path) => /\.tsx?$/.test(path) && !path.startsWith(`${MIGRATIONS}/`))
    .map((path) => ({ path, text: readFileSync(path, 'utf8') }))
  const config = existsSync('audits.site.json')
    ? JSON.parse(readFileSync('audits.site.json', 'utf8'))
    : {}
  const kept = { ...KIT_KEPT, ...(config.conservation?.gardees ?? {}) }
  const tables = ownTables(snapshot, globalTables(files))
  const purged = purgedTables(files)
  const left = unmanaged(tables, purged, kept)
  writeMeasure(option(argv, '--json'), {
    outil: 'conservation',
    ok: true,
    chiffres: {
      tables: tables.length,
      purgees: tables.filter((t) => purged.has(t)).length,
      gardees: tables.filter((t) => !purged.has(t) && !left.includes(t)).length,
      sans_purge: left.length,
    },
    constats: left.map((table) => ({
      table,
      constat: 'ni purge ni durée de conservation déclarée',
      choisir:
        'une purge par âge dans le code, ou une raison dans audits.site.json (conservation.gardees)',
    })),
  })
  console.log(
    `${String(tables.length)} tables, ${String(left.length)} sans purge ni conservation déclarée.`,
  )
  for (const table of left) console.log(`- ${table}`)
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exit(main(process.argv.slice(2)))
/* node:coverage enable */
