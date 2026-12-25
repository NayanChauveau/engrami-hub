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
 * A migration as Payload writes it, with type-only imports and without the arguments it never
 * reads. Anything else is left as it is.
 * @param {string} source
 * @returns {string}
 */
export function tidyMigration(source) {
  let tidy = source.replace(
    /^import \{ MigrateUpArgs, MigrateDownArgs, sql \} from/m,
    'import { type MigrateDownArgs, type MigrateUpArgs, sql } from',
  )
  const signature = /(export async function (?:up|down)\(\{ )([^}]*)( \}: Migrate)/g
  const body = tidy.replace(signature, '')
  tidy = tidy.replace(signature, (_, start, names, end) => {
    const kept = names
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name === 'db' || new RegExp(`\\b${name}\\b`).test(body))
    return `${start}${kept.join(', ')}${end}`
  })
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
