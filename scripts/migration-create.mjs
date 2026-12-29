// pnpm db:migrate:create <name> [Payload's options]: Payload's migrate:create, then the new
// migrations made to pass the site's own checks. Payload's template (getMigrationTemplate of
// @payloadcms/drizzle, with no option to change it) imports its types as values (TS1484 under
// verbatimModuleSyntax) and takes `payload` and `req` that generated SQL never reads (TS6133
// under noUnusedParameters): each new migration failed the type check until fixed by hand.
// pnpm db:migrate:rebase uses tidyMigration too.
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * A migration as Payload writes it, with type-only imports and, in each function, only the
 * arguments its own body reads: none at all becomes `_args` (a removal migration with nothing to
 * run, série 57, 29 December 2026: its `db` and `sql` failed the type check). `sql` is imported
 * only when the file uses it, and the types alone by `import type` (no-import-type-side-effects). Anything else is left as it is.
 * @param {string} source
 * @returns {string}
 */
export function tidyMigration(source) {
  let tidy = source.replace(
    /^import \{ MigrateUpArgs, MigrateDownArgs, sql \} from/m,
    'import { type MigrateDownArgs, type MigrateUpArgs, sql } from',
  )
  const fn =
    /(export async function (?:up|down)\()\{ ([^}]*) \}(: Migrate\w+\): Promise<void> \{\n)([\s\S]*?)(^\})/gm
  tidy = tidy.replace(fn, (_, start, names, end, body, close) => {
    const kept = names
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name && new RegExp(`\\b${name}\\b`).test(body))
    const args = kept.length ? `{ ${kept.join(', ')} }` : '_args'
    return `${start}${args}${end}${body}${close}`
  })
  const code = tidy.replace(/^import [^\n]*\n/gm, '')
  if (!/\bsql\b/.test(code))
    tidy = tidy.replace(
      /^import \{ type MigrateDownArgs, type MigrateUpArgs, sql \} from/m,
      'import type { MigrateDownArgs, MigrateUpArgs } from',
    )
  return tidy
}

/** @param {string} path */
export function tidyMigrationFile(path) {
  writeFileSync(path, tidyMigration(readFileSync(path, 'utf8')))
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dir = 'src/migrations'
  const before = new Set(readdirSync(dir))
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      'node_modules/payload/bin.js',
      '--disable-transpile',
      'migrate:create',
      ...process.argv.slice(2),
    ],
    { stdio: 'inherit' },
  )
  const fresh = readdirSync(dir)
    .filter((file) => !before.has(file) && file.endsWith('.ts') && file !== 'index.ts')
    .map((file) => join(dir, file))
  for (const file of fresh) tidyMigrationFile(file)
  // Payload rewrites the index too, without the repository's formatting.
  if (fresh.length)
    spawnSync('node_modules/.bin/prettier', ['--write', ...fresh, join(dir, 'index.ts')], {
      stdio: 'ignore',
    })
  process.exit(result.status ?? 1)
}
