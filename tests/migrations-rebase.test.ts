// pnpm db:migrate:rebase (scripts/migrations-rebase.mjs): a branch's migration moved last, with a
// full snapshot. The git and Payload steps were tried on a real branch; here, the decisions.
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { test } from 'node:test'
import {
  DIR,
  handWritten,
  lastName,
  migrationIndex,
  migrationNames,
  ownMigrations,
  upStatements,
} from '../scripts/migrations-rebase.mjs'

const generated = `import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql\`
   ALTER TABLE "payout_accounts" ADD COLUMN "note" varchar;
  UPDATE "payout_accounts" SET "note" = 'x';\`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql\`
   ALTER TABLE "payout_accounts" DROP COLUMN "note";\`)
}
`

void test('migrations are named and ordered as Payload does, without the index nor snapshots', () => {
  assert.deepEqual(
    migrationNames(['index.ts', '20261203_2.json', '20261203_2.ts', '20261201_1.ts']),
    ['20261201_1', '20261203_2'],
  )
  assert.deepEqual(ownMigrations(['a', 'b', 'c'], ['a', 'c']), ['b'])
})

void test('the index lists every migration of the folder, in order', () => {
  const names = migrationNames(readdirSync(DIR))
  const index = migrationIndex(names)
  for (const name of names) assert.ok(index.includes(`name: '${name}',`), name)
  assert.equal(index.match(/import \* as migration_/g)?.length ?? 0, names.length)
})

void test('a regenerated migration always runs after every migration of the base', () => {
  // Payload stamps it with the clock: 11:50 UTC sorts before a hand-set 12:00 already on main.
  assert.equal(
    lastName('20261203_115030_note', ['20261203_082034_audit', '20261203_120000_choix']),
    '20261203_120001_note',
  )
  assert.equal(lastName('20261203_130000_note', ['20261203_120000_choix']), '20261203_130000_note')
  assert.equal(lastName('20261231_235959_note', ['20261231_235959_x']), '20270101_000000_note')
  assert.equal(lastName('20261203_115030', []), '20261203_115030')
})

void test('the statements of the up function, compared before and after', () => {
  assert.deepEqual(upStatements(generated), [
    'ALTER TABLE "payout_accounts" ADD COLUMN "note" varchar',
    `UPDATE "payout_accounts" SET "note" = 'x'`,
  ])
  // A generated migration holds no code of its own; a hand-written loop is reported.
  assert.deepEqual(handWritten(generated), [])
  const withCode = generated.replace(
    'await db.execute(sql`',
    "await payload.update({ collection: 'artworks', where: {}, data: {} })\n  await db.execute(sql`",
  )
  assert.deepEqual(handWritten(withCode), [
    "await payload.update({ collection: 'artworks', where: {}, data: {} })",
  ])
})

void test('odd names and sources: no label, no stamp, no SQL', () => {
  assert.equal(lastName('20261203_115030', ['20261203_120000_c']), '20261203_120001')
  assert.match(lastName('20261203_115030_b', ['zz_sans_horodatage']), /^\d{8}_\d{6}_b$/)
  assert.deepEqual(upStatements('export const nothing = 1'), [])
  assert.deepEqual(handWritten(''), [])
})
