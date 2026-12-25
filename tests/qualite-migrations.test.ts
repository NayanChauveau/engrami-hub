// squawk: a dangerous PostgreSQL migration is refused (scripts/qualite/migrations.mjs).
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { findings, upSql } from '../scripts/qualite/migrations.mjs'

const script = join(import.meta.dirname, '../scripts/qualite/migrations.mjs')

const migration = (up: string) => `import { sql } from '@payloadcms/db-postgres'
export async function up({ db }) {
  await db.execute(sql\`${up}\`)
}
export async function down({ db }) {
  await db.execute(sql\`DROP TABLE "never_read";\`)
}
`

void test('the SQL of up only, interpolations as a value', () => {
  const source = `export async function up({ db }) {
  await db.execute(sql\`ALTER TABLE "a" ADD COLUMN "b" varchar\`)
  await db.execute(sql\`UPDATE "a" SET "b" = \${slug} WHERE "id" = \${row.id}\`)
}
export async function down({ db }) {
  await db.execute(sql\`DROP TABLE "a";\`)
}`
  assert.equal(
    upSql(source),
    `ALTER TABLE "a" ADD COLUMN "b" varchar;\nUPDATE "a" SET "b" = 'x' WHERE "id" = 'x';`,
  )
})

void test('what Payload generates every time is not blocking; a dropped table is', () => {
  const found = findings([
    { file: 'm.sql', line: 1, rule_name: 'prefer-bigint-over-int', message: 'int' },
    { file: 'm.sql', line: 2, rule_name: 'ban-drop-table', message: 'drop' },
  ])
  assert.deepEqual(
    found.map((finding) => [finding.migration, finding.regle, finding.bloquant]),
    [
      ['m', 'prefer-bigint-over-int', false],
      ['m', 'ban-drop-table', true],
    ],
  )
})

void test('proof: a new migration that drops a column fails; marked on purpose, it passes', () => {
  const site = mkdtempSync(join(tmpdir(), 'squawk-preuve-'))
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', site, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      stdio: 'ignore',
    })
  mkdirSync(join(site, 'src/migrations'), { recursive: true })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(site, 'src/migrations/20260101_000000_a.ts'), migration('DROP TABLE "old";'))
  writeFileSync(join(site, 'src/migrations/index.ts'), 'export const migrations = []\n')
  git('add', '.')
  git('commit', '-qm', 'base')
  git('checkout', '-qb', 'branche')
  const check = () =>
    spawnSync('node', [script, '--racine', site, '--depuis', 'main'], { encoding: 'utf8' })
  // An old dangerous migration is history: nothing new since main.
  assert.equal(check().status, 0)
  writeFileSync(
    join(site, 'src/migrations/20260102_000000_b.ts'),
    migration('ALTER TABLE "artists" DROP COLUMN "bio";'),
  )
  git('add', '.')
  git('commit', '-qm', 'dangereuse')
  const refused = check()
  assert.equal(refused.status, 1, refused.stdout)
  assert.match(refused.stderr, /20260102_000000_b:\d+ ban-drop-column/)
  writeFileSync(
    join(site, 'src/migrations/20260102_000000_b.ts'),
    migration(
      '-- La colonne n’est plus lue depuis la release précédente.\n-- squawk-ignore ban-drop-column\nALTER TABLE "artists" DROP COLUMN "bio";',
    ),
  )
  git('add', '.')
  git('commit', '-qm', 'assumée')
  const accepted = check()
  assert.equal(accepted.status, 0, accepted.stderr)
})
