#!/usr/bin/env node
/**
 * squawk: refuses a dangerous PostgreSQL migration (nœud squawk-migrations).
 *
 *   node scripts/qualite/migrations.mjs                  every migration: counts for the audits,
 *                                                         never fails (they ran in production)
 *   node scripts/qualite/migrations.mjs --depuis main    the migrations the branch adds: a
 *                                                         dangerous operation fails (the pre-lot)
 *   … --racine <folder>, --json <path>
 *
 * Payload's migrations are TypeScript: the SQL of `up` is taken from its sql`…` templates (an
 * interpolation becomes 'x'), then linted as PostgreSQL inside a transaction (Payload runs each
 * migration in one). squawk-cli is a dependency of the kit (no Homebrew formula; the same version
 * on the machine and anywhere else).
 *
 * What blocks: what breaks the running site or loses data (a table, column or type dropped, a
 * column's type changed, a required column added without default, a rename the running code does
 * not know). What Payload generates every time goes to the report only (NOISE). A dangerous
 * operation meant on purpose says so in its SQL: a comment with why, then `-- squawk-ignore <rule>`
 * alone on the line above the statement.
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { absent, enterRoot, localProgram, option, run, writeMeasure } from './outils.mjs'

export const MIGRATIONS = 'src/migrations'
/**
 * Rules Payload's generated migrations meet every time, on tables of a few thousand rows: said in
 * the audits' report, never blocking. Measured on a site, 52 migrations (6 December 2026).
 */
export const NOISE = [
  'require-lock-timeout',
  'require-statement-timeout',
  'prefer-bigint-over-int',
  'prefer-bigint-over-smallint',
  'prefer-identity',
  'prefer-text-field',
  'prefer-timestamptz',
  'prefer-robust-stmts',
  // Inside Payload's transaction, CREATE INDEX CONCURRENTLY is impossible.
  'require-concurrent-index-creation',
  'require-concurrent-index-deletion',
  // Payload adds a foreign key for each relation, mostly on a table it creates in the same file.
  'adding-foreign-key-constraint',
  'constraint-missing-not-valid',
  'require-enum-value-ordering',
]

/**
 * The SQL of a migration's `up`: its sql`…` templates, interpolations as 'x'.
 * @param {string} source the migration's TypeScript
 */
export function upSql(source) {
  const start = source.indexOf('function up')
  const end = source.indexOf('function down')
  const up = source.slice(start < 0 ? 0 : start, end > start ? end : undefined)
  return [...up.matchAll(/sql`([\s\S]*?)`/g)]
    .map((match) =>
      (match[1] ?? '')
        .replace(/\$\{[^}]*\}/g, "'x'")
        .trim()
        .replace(/;?$/, ';'),
    )
    .join('\n')
}

/**
 * squawk's findings, each blocking or not.
 * @param {{ file: string, line: number, rule_name: string, message: string, help?: string | null }[]} report
 */
export const findings = (report) =>
  report.map((finding) => ({
    migration: finding.file.replace(/\.sql$/, ''),
    ligne: finding.line,
    regle: finding.rule_name,
    message: finding.message,
    bloquant: !NOISE.includes(finding.rule_name),
  }))

/** The migrations the branch adds (their names, without .ts). */
function addedSince(since) {
  const done = run('git', [
    'diff',
    '--name-only',
    '--diff-filter=A',
    since,
    'HEAD',
    '--',
    MIGRATIONS,
  ])
  return done.stdout
    .split('\n')
    .filter((path) => path.endsWith('.ts') && !path.endsWith('/index.ts'))
    .map((path) => path.slice(MIGRATIONS.length + 1, -3))
}

// The command line, run by the proofs in a child process.
/* node:coverage disable */
function main(argv) {
  const since = option(argv, '--depuis')
  const root = enterRoot(argv)
  const program = localProgram(root, 'squawk')
  if (!program) return absent('squawk', 'migrations PostgreSQL dangereuses ; pnpm install', argv)
  if (!existsSync(MIGRATIONS)) {
    console.log(`Migrations : pas de dossier ${MIGRATIONS}.`)
    return 0
  }
  const names = since
    ? addedSince(since)
    : readdirSync(MIGRATIONS)
        .filter((file) => file.endsWith('.ts') && file !== 'index.ts')
        .map((file) => file.slice(0, -3))
  if (!names.length) {
    console.log(`Migrations : aucune nouvelle depuis ${since}.`)
    return 0
  }
  const work = mkdtempSync(join(tmpdir(), 'squawk-'))
  try {
    for (const name of names)
      writeFileSync(
        join(work, `${name}.sql`),
        upSql(readFileSync(join(MIGRATIONS, `${name}.ts`), 'utf8')),
      )
    const done = run(
      program,
      ['--reporter', 'json', '--assume-in-transaction', ...names.map((name) => `${name}.sql`)],
      { cwd: work },
    )
    if (done.status !== 0 && done.status !== 1) {
      console.error(`squawk a échoué (${String(done.status)}) : ${done.stderr.trim()}`)
      return 2
    }
    const found = findings(JSON.parse(done.stdout || '[]'))
    const blocking = found.filter((finding) => finding.bloquant)
    const fails = since !== undefined && blocking.length > 0
    writeMeasure(option(argv, '--json'), {
      outil: 'squawk',
      ok: blocking.length === 0,
      chiffres: {
        migrations: names.length,
        dangereuses: blocking.length,
        bruit: found.length - blocking.length,
      },
      constats: found,
    })
    for (const finding of blocking)
      console[fails ? 'error' : 'log'](
        `${fails ? '✗' : '!'} ${finding.migration}:${finding.ligne} ${finding.regle} : ${finding.message}`,
      )
    if (fails) {
      console.error(
        `\n${blocking.length} opération(s) dangereuse(s) dans les nouvelles migrations. La découper (ajouter, remplir, puis contraindre), ou l'assumer dans son SQL : un commentaire qui dit pourquoi, puis -- squawk-ignore <règle> seul sur la ligne au-dessus.`,
      )
      return 1
    }
    console.log(
      `Migrations : ${names.length} relue(s), ${blocking.length} opération(s) dangereuse(s)${since ? '' : ' (déjà passées en production, au rapport)'}, ${found.length - blocking.length} constat(s) de style Payload.`,
    )
    return 0
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exit(main(process.argv.slice(2)))
/* node:coverage enable */
