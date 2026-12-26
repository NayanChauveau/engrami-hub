import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sql } from '@payloadcms/db-postgres/drizzle'
import {
  getTableConfig,
  integer,
  pgTable,
  serial,
  varchar,
  type PgTable,
} from '@payloadcms/db-postgres/drizzle/pg-core'
import { resolveModules } from '../src/core/modules/resolve'
import type { SchemaComplement, SiteModule } from '../src/core/modules/types'
import { schemaComplements } from '../src/core/payload/schema-complements'

/**
 * SiteModule.schema: what a module's tables need beyond their collections (unique indexes on part
 * of the rows, an `ON DELETE` other than Payload's `set null`), told to the configuration through
 * the adapter's `afterSchemaInit`. Nothing declared, nothing changes.
 */

/** Two tables as Payload builds them: a column `follow_id` whose foreign key is `set null`. */
function tables() {
  const follows = pgTable('follows', {
    id: serial('id').primaryKey(),
    email: varchar('email').notNull(),
    account: varchar('account'),
    artistId: varchar('artist_id').notNull(),
  })
  const places = pgTable('places', {
    id: serial('id').primaryKey(),
    follow: integer('follow_id').references(() => follows.id, { onDelete: 'set null' }),
  })
  return { follows, places } as Record<string, PgTable>
}

/** Payload's extendTable: the extra config of a table, merged with what it already had. */
function extendTable({
  table,
  extraConfig,
}: {
  table: PgTable
  extraConfig?: (columns: Record<string, unknown>) => Record<string, unknown>
}) {
  const symbol = Object.getOwnPropertySymbols(table).find(
    (one) => one.description === 'drizzle:ExtraConfigBuilder',
  )
  assert.ok(symbol)
  const original = Reflect.get(table, symbol) as
    ((columns: Record<string, unknown>) => Record<string, unknown>) | undefined
  Reflect.set(table, symbol, (columns: Record<string, unknown>) => ({
    ...(original?.(columns) ?? {}),
    ...(extraConfig?.(columns) ?? {}),
  }))
}

const run = (complements: readonly SchemaComplement[], schemaTables = tables()) => {
  const hook = schemaComplements(complements)
  const schema = { enums: {}, relations: {}, tables: schemaTables }
  void hook({ adapter: {} as never, extendTable: extendTable as never, schema: schema as never })
  return schemaTables
}

const follows: SchemaComplement = {
  table: 'follows',
  uniqueIndexes: [
    {
      name: 'follows_account_artist_idx',
      columns: ['account', 'artist_id'],
      where: '"account" IS NOT NULL',
    },
  ],
}

void test('SiteModule.schema: a unique index on part of the rows joins its table', () => {
  const { follows: table } = run([follows])
  assert.ok(table)
  const [index] = getTableConfig(table).indexes
  assert.ok(index)
  assert.equal(index.config.name, 'follows_account_artist_idx')
  assert.equal(index.config.unique, true)
  assert.deepEqual(
    index.config.columns.map((column): unknown => Reflect.get(column, 'name')),
    ['account', 'artist_id'],
  )
  assert.deepEqual(index.config.where, sql.raw('"account" IS NOT NULL'))
})

void test('SiteModule.schema: an index Payload cannot pose, a GIN or a partial btree', () => {
  const { follows: table } = run([
    {
      table: 'follows',
      indexes: [
        {
          name: 'follows_email_trgm_idx',
          using: 'gin',
          on: { column: 'email', opclass: 'gin_trgm_ops' },
        },
        {
          name: 'follows_email_lower_trgm_idx',
          using: 'gin',
          on: { expression: '(lower("email")) gin_trgm_ops' },
        },
        {
          name: 'follows_waiting_idx',
          using: 'btree',
          on: { column: 'artist_id' },
          where: '"account" IS NULL',
        },
      ],
    },
  ])
  assert.ok(table)
  const [column, expression, partial] = getTableConfig(table).indexes
  assert.ok(column && expression && partial)
  assert.deepEqual(
    [column, expression, partial].map((index) => [
      index.config.name,
      index.config.method,
      index.config.unique,
    ]),
    [
      ['follows_email_trgm_idx', 'gin', false],
      ['follows_email_lower_trgm_idx', 'gin', false],
      ['follows_waiting_idx', 'btree', false],
    ],
  )
  const [onColumn] = column.config.columns
  assert.equal(Reflect.get(Object(onColumn), 'name'), 'email')
  assert.equal(
    Reflect.get(Object(Reflect.get(Object(onColumn), 'indexConfig')), 'opClass'),
    'gin_trgm_ops',
  )
  assert.deepEqual(expression.config.columns, [sql.raw('(lower("email")) gin_trgm_ops')])
  assert.equal(column.config.where, undefined)
  assert.deepEqual(partial.config.where, sql.raw('"account" IS NULL'))
  // A column that does not exist throws when the table's config is read, as for a unique index.
  const { follows: wrong } = run([
    { table: 'follows', indexes: [{ name: 'x', using: 'gin', on: { column: 'nope' } }] },
  ])
  assert.ok(wrong)
  assert.throws(() => getTableConfig(wrong), /colonne follows\.nope introuvable/)
})

void test('SiteModule.schema: a foreign key takes the ON DELETE declared, the others stay', () => {
  const { places } = run([
    { table: 'places', onDelete: [{ column: 'follow_id', action: 'cascade' }] },
  ])
  assert.ok(places)
  assert.deepEqual(
    getTableConfig(places).foreignKeys.map((key) => key.onDelete),
    ['cascade'],
  )
  const { places: untouched } = run([follows])
  assert.ok(untouched)
  assert.deepEqual(
    getTableConfig(untouched).foreignKeys.map((key) => key.onDelete),
    ['set null'],
  )
})

void test('SiteModule.schema: nothing declared, nothing changes; a wrong name throws', () => {
  const { follows: table, places } = run([])
  assert.ok(table && places)
  assert.deepEqual(getTableConfig(table).indexes, [])
  assert.deepEqual(
    getTableConfig(places).foreignKeys.map((key) => key.onDelete),
    ['set null'],
  )
  assert.throws(() => run([{ table: 'absent' }]), /table absent introuvable/)
  // A column that does not exist throws when the table's config is read (drizzle-kit, the base).
  const { follows: wrong } = run([
    { ...follows, uniqueIndexes: [{ name: 'x', columns: ['nope'], where: 'true' }] },
  ])
  assert.ok(wrong)
  assert.throws(() => getTableConfig(wrong), /colonne follows\.nope introuvable/)
  assert.throws(
    () => run([{ table: 'follows', onDelete: [{ column: 'email', action: 'cascade' }] }]),
    /aucune clé étrangère sur follows\.email/,
  )
})

void test('SiteModule.schema: the complements of the modules, gathered in their order', () => {
  const moduleOf = (
    name: string,
    dependsOn: string[],
    schema?: SchemaComplement[],
  ): SiteModule => ({
    name,
    dependsOn,
    ...(schema ? { schema } : {}),
  })
  const places: SchemaComplement = { table: 'places' }
  assert.deepEqual(resolveModules([moduleOf('a', []), moduleOf('b', ['a'])]).schema, [])
  assert.deepEqual(
    resolveModules([moduleOf('b', ['a'], [places]), moduleOf('a', [], [follows])]).schema,
    [follows, places],
  )
})
