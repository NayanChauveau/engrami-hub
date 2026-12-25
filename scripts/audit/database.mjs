#!/usr/bin/env node
/**
 * The database, measured for the release audit (pnpm audits --avec base), read only:
 *
 *   node scripts/audit/database.mjs [--url <postgresql://…>] [--sortie <fichier.json>] [--requetes]
 *
 * - without --requetes (source « base »): size of each table and of the whole base, foreign keys
 *   without an index, tables read by sequential scans, indexes never used. Defaults to the local
 *   development base (DATABASE_URL, from .env): its data is the demo's, so the sizes say little,
 *   the missing indexes say a lot.
 * - with --requetes (source « requetes »): what pg_stat_statements saw, slow queries and repeated
 *   ones (the signature of N+1: the same one-row SELECT run hundreds of times). tests/run.mjs runs
 *   it at the end of a suite started with AUDIT_MESURES, on its throwaway PostgreSQL.
 *
 * Every session is read only (default_transaction_read_only): the audit never writes.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { measures } from './measures.mjs'

/** A table larger than this, read mostly by sequential scans, is worth an index. */
export const SEQ_SCAN_ROWS = 1000
/** A query slower than this on average is « slow ». */
export const SLOW_MS = 50
/** A one-row SELECT run at least this often in a test run looks like N+1. */
export const REPEATED_CALLS = 200
const TOP = 10

/** @typedef {{ query: string, calls: number, totalMs: number, rows: number, meanMs: number }} Statement */

/**
 * Foreign keys whose columns do not lead any index of their table: each delete or update of the
 * referenced row, and each join on it, reads the whole table.
 * @param {{ table: string, name: string, columns: number[], names: string[] }[]} keys
 * @param {{ table: string, columns: number[] }[]} indexes
 */
export function foreignKeysWithoutIndex(keys, indexes) {
  return keys.filter(
    (key) =>
      !indexes.some(
        (index) =>
          index.table === key.table &&
          index.columns.length >= key.columns.length &&
          key.columns.every((column) =>
            index.columns.slice(0, key.columns.length).includes(column),
          ),
      ),
  )
}

/**
 * @param {{ table: string, seqScan: number, idxScan: number, rows: number }[]} tables
 * @param {number} [minRows]
 */
export function sequentialTables(tables, minRows = SEQ_SCAN_ROWS) {
  return tables.filter((table) => table.rows >= minRows && table.seqScan > table.idxScan)
}

const IGNORED =
  /^\s*(begin|commit|rollback|set|show|savepoint|release|create|alter|drop|comment|grant|revoke|lock|truncate|listen|notify|select\s+pg_|select\s+set_config)\b/i

/**
 * pg_stat_statements rows of several databases (the suite has one per group), the same query
 * summed. Transaction control, settings and schema changes (migrations) are left out.
 * @param {{ query: string, calls: number, totalMs: number, rows: number }[]} rows
 * @returns {Statement[]}
 */
export function mergeStatements(rows) {
  /** @type {Map<string, { query: string, calls: number, totalMs: number, rows: number }>} */
  const merged = new Map()
  for (const row of rows) {
    if (IGNORED.test(row.query) || /pg_stat_statements|pg_catalog\./i.test(row.query)) continue
    const query = row.query.replace(/\s+/g, ' ').trim()
    const known = merged.get(query) ?? { query, calls: 0, totalMs: 0, rows: 0 }
    known.calls += row.calls
    known.totalMs += row.totalMs
    known.rows += row.rows
    merged.set(query, known)
  }
  return [...merged.values()].map((row) => ({
    ...row,
    meanMs: row.calls ? row.totalMs / row.calls : 0,
  }))
}

/**
 * The N+1 signature: a SELECT returning one row at most per call, run again and again.
 * @param {Statement[]} statements @param {number} [minCalls]
 */
export function repeatedQueries(statements, minCalls = REPEATED_CALLS) {
  return statements
    .filter((s) => /^\s*select\b/i.test(s.query) && s.calls >= minCalls && s.rows <= s.calls)
    .toSorted((a, b) => b.calls - a.calls)
}

/** @param {Statement[]} statements @param {number} [minMs] */
export function slowQueries(statements, minMs = SLOW_MS) {
  return statements.filter((s) => s.meanMs >= minMs).toSorted((a, b) => b.meanMs - a.meanMs)
}

const short = (query) => (query.length > 160 ? `${query.slice(0, 157)}…` : query)
const ms = (value) => Math.round(value * 10) / 10

/**
 * The « base » measures, from what the catalog says.
 * @param {{ tables: { table: string, bytes: number, rows: number, seqScan: number, idxScan: number }[],
 *   keys: Parameters<typeof foreignKeysWithoutIndex>[0], indexes: Parameters<typeof foreignKeysWithoutIndex>[1],
 *   unused: { index: string, table: string, bytes: number }[], database: string }} catalog
 */
export function baseMeasures(catalog, now = new Date()) {
  const total = catalog.tables.reduce((sum, table) => sum + table.bytes, 0)
  const largest = catalog.tables.toSorted((a, b) => b.bytes - a.bytes).slice(0, TOP)
  const missing = foreignKeysWithoutIndex(catalog.keys, catalog.indexes)
  const sequential = sequentialTables(catalog.tables)
  return measures('base', 'Base de données', {
    now,
    metrics: [
      {
        id: 'base.bytes',
        label: 'Taille de la base (tables et index)',
        value: total,
        unit: 'bytes',
        better: 'lower',
      },
      {
        id: 'base.tables',
        label: 'Nombre de tables',
        value: catalog.tables.length,
        unit: 'count',
        better: 'lower',
      },
      {
        id: 'base.fk-sans-index',
        label: 'Clés étrangères sans index',
        value: missing.length,
        unit: 'count',
        better: 'lower',
      },
      {
        id: 'base.lectures-sequentielles',
        label: `Tables de ${SEQ_SCAN_ROWS} lignes ou plus lues surtout en entier`,
        value: sequential.length,
        unit: 'count',
        better: 'lower',
      },
      ...largest.map((table) => ({
        id: `base.table.${table.table}.bytes`,
        label: `Table ${table.table} (${table.rows.toLocaleString('fr-FR')} lignes)`,
        value: table.bytes,
        unit: 'bytes',
        better: 'lower',
      })),
    ],
    findings: [
      ...missing.map((key) => ({
        level: /** @type {const} */ ('attention'),
        text: `Clé étrangère sans index : ${key.table}(${key.names.join(', ')}) (${key.name}). Index à créer par une migration.`,
      })),
      ...sequential.map((table) => ({
        level: /** @type {const} */ ('attention'),
        text: `${table.table} (${table.rows} lignes) est lue ${table.seqScan} fois en entier contre ${table.idxScan} fois par un index.`,
      })),
      ...catalog.unused.map((index) => ({
        level: /** @type {const} */ ('info'),
        text: `Index jamais utilisé depuis la remise à zéro des statistiques : ${index.index} sur ${index.table}.`,
      })),
    ],
    notes: [
      `Base mesurée : ${catalog.database}. Sur une base de développement, les tailles sont celles des données de démo : les index manquants et les lectures comptent plus que les octets.`,
    ],
  })
}

/**
 * The « requetes » measures, from pg_stat_statements.
 * @param {Statement[]} statements
 */
export function queryMeasures(statements, now = new Date()) {
  const repeated = repeatedQueries(statements)
  const slow = slowQueries(statements)
  const calls = statements.reduce((sum, s) => sum + s.calls, 0)
  const totalMs = statements.reduce((sum, s) => sum + s.totalMs, 0)
  const top = statements.toSorted((a, b) => b.totalMs - a.totalMs).slice(0, TOP)
  return measures('requetes', 'Requêtes pendant les tests (pg_stat_statements)', {
    now,
    metrics: [
      {
        id: 'requetes.appels',
        label: 'Requêtes exécutées par la suite',
        value: calls,
        unit: 'count',
        better: 'lower',
      },
      {
        id: 'requetes.temps',
        label: 'Temps passé dans la base',
        value: totalMs,
        unit: 'ms',
        better: 'lower',
      },
      {
        id: 'requetes.distinctes',
        label: 'Requêtes différentes',
        value: statements.length,
        unit: 'count',
        better: 'lower',
      },
      {
        id: 'requetes.repetees',
        label: `Requêtes d'une ligne lancées ${REPEATED_CALLS} fois ou plus (N+1 probable)`,
        value: repeated.length,
        unit: 'count',
        better: 'lower',
      },
      {
        id: 'requetes.lentes',
        label: `Requêtes de ${SLOW_MS} ms ou plus en moyenne`,
        value: slow.length,
        unit: 'count',
        better: 'lower',
      },
    ],
    findings: [
      ...slow.slice(0, TOP).map((s) => ({
        level: /** @type {const} */ ('attention'),
        text: `Lente : ${ms(s.meanMs)} ms en moyenne, ${s.calls} appels : \`${short(s.query)}\``,
      })),
      ...repeated.slice(0, TOP).map((s) => ({
        level: /** @type {const} */ ('attention'),
        text: `Répétée : ${s.calls} appels, ${ms(s.rows / s.calls)} ligne par appel (N+1 probable, à charger en une fois) : \`${short(s.query)}\``,
      })),
    ],
    notes: [
      'Les plus coûteuses en temps total :',
      ...top.map((s) => `${ms(s.totalMs)} ms, ${s.calls} appels : \`${short(s.query)}\``),
    ],
  })
}

/** @param {import('pg').Client} client */
async function readCatalog(client) {
  const { rows: tables } = await client.query(`
    SELECT c.relname AS table, pg_total_relation_size(c.oid)::bigint AS bytes,
           coalesce(s.n_live_tup, 0)::bigint AS rows, coalesce(s.seq_scan, 0)::bigint AS seq_scan,
           coalesce(s.idx_scan, 0)::bigint AS idx_scan
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
    WHERE c.relkind IN ('r', 'p') AND n.nspname = current_schema()`)
  const { rows: keys } = await client.query(`
    SELECT c.conrelid::regclass::text AS table, c.conname AS name, c.conkey AS columns,
           array(SELECT a.attname FROM unnest(c.conkey) k JOIN pg_attribute a
                 ON a.attrelid = c.conrelid AND a.attnum = k)::text[] AS names
    FROM pg_constraint c WHERE c.contype = 'f' AND c.connamespace = current_schema()::regnamespace`)
  const { rows: indexes } = await client.query(`
    SELECT i.indrelid::regclass::text AS table, string_to_array(i.indkey::text, ' ')::int[] AS columns
    FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid
    WHERE c.relnamespace = current_schema()::regnamespace`)
  const { rows: unused } = await client.query(`
    SELECT s.indexrelname AS index, s.relname AS table, pg_relation_size(s.indexrelid)::bigint AS bytes
    FROM pg_stat_user_indexes s JOIN pg_index i ON i.indexrelid = s.indexrelid
    WHERE s.idx_scan = 0 AND NOT i.indisunique AND NOT i.indisprimary
    ORDER BY bytes DESC LIMIT ${TOP}`)
  const {
    rows: [{ name }],
  } = await client.query('SELECT current_database() AS name')
  return {
    database: name,
    tables: tables.map((t) => ({
      table: t.table,
      bytes: Number(t.bytes),
      rows: Number(t.rows),
      seqScan: Number(t.seq_scan),
      idxScan: Number(t.idx_scan),
    })),
    keys: keys.map((k) => ({ ...k, columns: k.columns.map(Number) })),
    indexes: indexes.map((i) => ({ table: i.table, columns: i.columns.map(Number) })),
    unused: unused.map((u) => ({ ...u, bytes: Number(u.bytes) })),
  }
}

/** @param {import('pg').Client} client */
async function readStatements(client) {
  const { rows: installed } = await client.query(
    "SELECT quote_ident(extnamespace::regnamespace::text) AS schema FROM pg_extension WHERE extname = 'pg_stat_statements'",
  )
  const schema = installed[0]?.schema
  if (!schema)
    throw new Error(
      'pg_stat_statements absent de cette base : lancer la suite avec AUDIT_MESURES (pnpm audits --avec suite), qui l’active.',
    )
  const { rows } = await client.query(
    `SELECT query, calls::bigint AS calls, total_exec_time AS total_ms, rows::bigint AS rows FROM ${schema}.pg_stat_statements`,
  )
  return rows.map((r) => ({
    query: r.query,
    calls: Number(r.calls),
    totalMs: Number(r.total_ms),
    rows: Number(r.rows),
  }))
}

/** Hides the password of a connection string, for messages. */
export const redact = (url) => url.replace(/\/\/([^:/@]+):[^@]*@/, '//$1:***@')

async function main() {
  const { values } = parseArgs({
    options: {
      url: { type: 'string' },
      sortie: { type: 'string' },
      requetes: { type: 'boolean', default: false },
    },
  })
  if (!values.url && !process.env['DATABASE_URL'] && existsSync('.env')) process.loadEnvFile('.env')
  const url = values.url ?? process.env['DATABASE_URL']
  if (!url) throw new Error('Aucune base : --url, ou DATABASE_URL (.env).')
  const { default: pg } = await import('pg')
  const client = new pg.Client({
    connectionString: url,
    options: '-c default_transaction_read_only=on',
    connectionTimeoutMillis: 5000,
  })
  try {
    await client.connect()
  } catch (error) {
    throw new Error(
      `Base injoignable (${redact(url)}) : ${error.message}. Base locale : pnpm db:start.`,
      { cause: error },
    )
  }
  try {
    const result = values.requetes
      ? queryMeasures(mergeStatements(await readStatements(client)))
      : baseMeasures(await readCatalog(client))
    const text = `${JSON.stringify(result, null, 2)}\n`
    if (values.sortie) {
      mkdirSync(dirname(values.sortie), { recursive: true })
      writeFileSync(values.sortie, text)
      console.log(
        `${result.title} : ${result.findings.length} constat(s), mesures dans ${values.sortie}.`,
      )
    } else process.stdout.write(text)
  } finally {
    await client.end()
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
