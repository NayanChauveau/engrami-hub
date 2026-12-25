#!/usr/bin/env node
/**
 * The fields the code filters or sorts on that no index leads, without a database (pnpm audits).
 * The release's performance audit found them by reading the code (8 décembre 2026 : orders.payment_id,
 * customers.email…) ; `audit:base` needed the running base and saw only foreign keys.
 *
 *   node scripts/qualite/index-base.mjs [--racine <dossier>] [--json <fichier>]
 *
 * The schema: the latest Payload snapshot (src/migrations/*.json), then every index the migrations
 * create or drop in their `up` (hand-written SQL comes after the last snapshot). The fields: each
 * Payload call on a collection (`collection: 'slug'`) and its `where` keys (`field: { equals: … }`)
 * and `sort`. A file that names one collection gives it every such key in the file (a `where`
 * built by a helper); a file that names several gives each the keys of its own call. A field is
 * the column `snake_case(field)` (a group's `customer.email`: `customer_email`) of the table
 * `snake_case(slug)`; a key that is no column of the table (a localized field, a relation of
 * many, a variable) is left out. Indexed: the primary key, or any index or unique constraint whose
 * first column is the field.
 *
 * Reads only, never blocks: the findings go to the release's audit, which decides.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { enterRoot, option, writeMeasure } from './outils.mjs'

export const MIGRATIONS = 'src/migrations'
const OPERATORS =
  'equals|not_equals|in|not_in|less_than|less_than_equal|greater_than|greater_than_equal|like|contains|exists|near|all|within|intersects'

/** `paymentId` → `payment_id`, `customer.email` → `customer_email`, `sale-links` → `sale_links`. */
export const snake = (name) =>
  name
    .replace(/[.-]/g, '_')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()

/**
 * The tables and their leading index columns: the snapshot, then the migrations' own SQL.
 * @param {any} snapshot a Payload (drizzle) snapshot, or null
 * @param {{ name: string, text: string }[]} migrations the .ts migrations, any order
 * @returns {Map<string, { columns: Set<string>, indexed: Set<string> }>}
 */
export function schemaOf(snapshot, migrations = []) {
  /** @type {Map<string, { columns: Set<string>, indexed: Set<string> }>} */
  const tables = new Map()
  const table = (name) => {
    const known = tables.get(name) ?? { columns: new Set(), indexed: new Set(['id']) }
    tables.set(name, known)
    return known
  }
  for (const value of Object.values(snapshot?.tables ?? {})) {
    const entry = table(value.name)
    for (const column of Object.keys(value.columns ?? {})) entry.columns.add(column)
    for (const index of Object.values(value.indexes ?? {})) {
      const first = index.columns?.[0]
      if (first && !first.isExpression) entry.indexed.add(first.expression)
    }
    for (const unique of Object.values(value.uniqueConstraints ?? {}))
      if (unique.columns?.[0]) entry.indexed.add(unique.columns[0])
    for (const key of Object.values(value.compositePrimaryKeys ?? {}))
      if (key.columns?.[0]) entry.indexed.add(key.columns[0])
  }
  /** @type {Map<string, { table: string, column: string }>} */
  const created = new Map()
  for (const migration of migrations.toSorted((a, b) => a.name.localeCompare(b.name))) {
    const up = migration.text.split(/export\s+async\s+function\s+down/)[0] ?? ''
    for (const match of up.matchAll(
      /CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?"?([\w]+)"?\s+ON\s+(?:"?public"?\.)?"?(\w+)"?\s*(?:USING\s+\w+\s*)?\(\s*"?(\w+)"?/gi,
    ))
      created.set(match[1] ?? '', { table: match[2] ?? '', column: match[3] ?? '' })
    for (const match of up.matchAll(
      /DROP\s+INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+EXISTS\s+)?(?:"?public"?\.)?"?(\w+)"?/gi,
    ))
      created.delete(match[1] ?? '')
  }
  for (const { table: name, column } of created.values()) table(name).indexed.add(column)
  return tables
}

/**
 * The fields each collection is filtered or sorted on, with where.
 * A collection is named by `collection: 'slug'`, or by a helper's first argument
 * (`find('supports', { email: … })`) when that slug is a table (`isTable`).
 * @param {{ path: string, text: string }[]} files the code (no tests, no migrations)
 * @param {(slug: string) => boolean} [isTable]
 * @returns {{ collection: string, field: string, where: string }[]}
 */
export function filteredFields(files, isTable = () => false) {
  const found = []
  const keys = (text) => {
    const fields = []
    for (const match of text.matchAll(
      new RegExp(
        `(?:^|[\\s{,(])(['"]?)([A-Za-z_][\\w.]*)\\1\\s*:\\s*\\{\\s*(?:${OPERATORS})\\s*:`,
        'g',
      ),
    ))
      fields.push({ field: match[2] ?? '', at: match.index })
    for (const match of text.matchAll(/\bsort\s*:\s*(\[[^\]]*\]|'[^']*'|"[^"]*")/g))
      for (const name of (match[1] ?? '').matchAll(/['"]-?([\w.]+)['"]/g))
        fields.push({ field: name[1] ?? '', at: match.index })
    return fields
  }
  const lineOf = (text, at) => text.slice(0, at).split('\n').length
  for (const file of files) {
    const calls = [
      ...file.text.matchAll(/\bcollection\s*:\s*['"]([\w-]+)['"]/g),
      ...[...file.text.matchAll(/\b\w+\(\s*['"]([\w-]+)['"]\s*,/g)].filter((call) =>
        isTable(call[1] ?? ''),
      ),
    ].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    const slugs = new Set(calls.map((call) => call[1] ?? ''))
    if (!slugs.size) continue
    if (slugs.size === 1) {
      const [collection = ''] = slugs
      for (const { field, at } of keys(file.text))
        found.push({ collection, field, where: `${file.path}:${String(lineOf(file.text, at))}` })
      continue
    }
    calls.forEach((call, index) => {
      const start = call.index ?? 0
      const end = Math.min(calls[index + 1]?.index ?? file.text.length, start + 1500)
      for (const { field, at } of keys(file.text.slice(start, end)))
        found.push({
          collection: call[1] ?? '',
          field,
          where: `${file.path}:${String(lineOf(file.text, start + at))}`,
        })
    })
  }
  return found
}

/**
 * The filtered columns without an index, one line per column (every place that filters on it).
 * @param {ReturnType<typeof schemaOf>} schema @param {ReturnType<typeof filteredFields>} fields
 */
export function missingIndexes(schema, fields) {
  /** @type {Map<string, { table: string, colonne: string, endroits: string[] }>} */
  const missing = new Map()
  let filtered = 0
  const seen = new Set()
  for (const { collection, field, where } of fields) {
    const name = snake(collection)
    const table = schema.get(name)
    const column = snake(field)
    if (!table?.columns.has(column)) continue
    const key = `${name}.${column}`
    if (!seen.has(key)) {
      seen.add(key)
      filtered++
    }
    if (table.indexed.has(column)) continue
    const entry = missing.get(key) ?? { table: name, colonne: column, endroits: [] }
    if (!entry.endroits.includes(where)) entry.endroits.push(where)
    missing.set(key, entry)
  }
  return {
    filtered,
    missing: [...missing.values()].sort((a, b) =>
      `${a.table}.${a.colonne}`.localeCompare(`${b.table}.${b.colonne}`),
    ),
  }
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
  const root = enterRoot(argv)
  const migrationFiles = existsSync(MIGRATIONS) ? readdirSync(MIGRATIONS) : []
  const latest = migrationFiles
    .filter((name) => /^\d.*\.json$/.test(name))
    .sort()
    .at(-1)
  const snapshot = latest ? JSON.parse(readFileSync(join(MIGRATIONS, latest), 'utf8')) : null
  const migrations = migrationFiles
    .filter((name) => /^\d.*\.ts$/.test(name))
    .map((name) => ({ name, text: readFileSync(join(MIGRATIONS, name), 'utf8') }))
  const schema = schemaOf(snapshot, migrations)
  const files = walk('src')
    .filter(
      (path) =>
        /\.tsx?$/.test(path) &&
        !path.startsWith(`${MIGRATIONS}/`) &&
        !path.includes('payload-types'),
    )
    .map((path) => ({ path: relative(root, join(root, path)), text: readFileSync(path, 'utf8') }))
  const { filtered, missing } = missingIndexes(
    schema,
    filteredFields(files, (slug) => schema.has(snake(slug))),
  )
  writeMeasure(option(argv, '--json'), {
    outil: 'index-base',
    ok: true,
    chiffres: { tables: schema.size, champs_filtres: filtered, sans_index: missing.length },
    constats: missing.map((entry) => ({
      champ: `${entry.table}.${entry.colonne}`,
      constat: 'filtré ou trié sans index',
      endroits: entry.endroits.slice(0, 3).join(', ') + (entry.endroits.length > 3 ? ', …' : ''),
    })),
  })
  if (!snapshot)
    console.log(`Aucun instantané de schéma dans ${MIGRATIONS} : seules les migrations sont lues.`)
  console.log(`${String(filtered)} champs filtrés ou triés, ${String(missing.length)} sans index.`)
  for (const entry of missing)
    console.log(`- ${entry.table}.${entry.colonne} : ${entry.endroits[0] ?? ''}`)
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exit(main(process.argv.slice(2)))
/* node:coverage enable */
