import type { postgresAdapter } from '@payloadcms/db-postgres'
import { sql } from '@payloadcms/db-postgres/drizzle'
import {
  ExtraConfigColumn,
  index as plainIndex,
  uniqueIndex,
  type PgColumn,
  type PgTable,
} from '@payloadcms/db-postgres/drizzle/pg-core'
import type { SchemaComplement, SchemaIndex } from '../modules/types'

/** Payload's hook, run once the schema is built (the adapter's `afterSchemaInit`). */
type SchemaHook = NonNullable<Parameters<typeof postgresAdapter>[0]['afterSchemaInit']>[number]

/** The column of this table with this name in the base (Payload keys its columns otherwise). */
function columnNamed(columns: Record<string, unknown>, name: string, table: string): PgColumn {
  const found = Object.values(columns).find(
    (column): column is PgColumn =>
      typeof column === 'object' && column !== null && Reflect.get(column, 'name') === name,
  )
  if (!found) throw new Error(`Complément du schéma : colonne ${table}.${name} introuvable`)
  return found
}

/** The column or expression an index is on; a column with an operator class (`gin_trgm_ops`). */
function indexTarget(on: SchemaIndex['on'], columns: Record<string, unknown>, table: string) {
  if ('expression' in on) return sql.raw(on.expression)
  const column = columnNamed(columns, on.column, table)
  if (!on.opclass) return column
  // The columns of a table's config (drizzle's ExtraConfigColumn) carry their operator class.
  if (!(column instanceof ExtraConfigColumn))
    throw new Error(
      `Complément du schéma : classe d'opérateurs impossible sur ${table}.${on.column}`,
    )
  return column.op(on.opclass)
}

/** One index of SchemaComplement.indexes, on the rows `where` keeps when it says so. */
function indexOf(index: SchemaIndex, columns: Record<string, unknown>, table: string) {
  const built = plainIndex(index.name).using(index.using, indexTarget(index.on, columns, table))
  return index.where ? built.where(sql.raw(index.where)) : built
}

/** The foreign keys Payload poses on the columns themselves (drizzle's InlineForeignKeys). */
function inlineForeignKeys(table: PgTable): object[] {
  const key = Object.getOwnPropertySymbols(table).find((symbol) =>
    symbol.description?.includes('InlineForeignKeys'),
  )
  const keys: unknown = key ? Reflect.get(table, key) : undefined
  if (!Array.isArray(keys)) throw new Error('Complément du schéma : clés étrangères illisibles')
  return keys.filter((one): one is object => typeof one === 'object' && one !== null)
}

/** The columns a foreign key holds, by their names in the base. */
function foreignKeyColumns(foreignKey: object): string[] {
  const reference: unknown = Reflect.get(foreignKey, 'reference')
  const read: unknown =
    typeof reference === 'function' ? Reflect.apply(reference, foreignKey, []) : null
  const columns: unknown = read && typeof read === 'object' ? Reflect.get(read, 'columns') : null
  return Array.isArray(columns)
    ? columns.map((column: unknown) => String(Reflect.get(Object(column), 'name')))
    : []
}

/**
 * The modules' complements to the schema (SiteModule.schema), as one Payload hook run after the
 * schema is built: each unique index on part of the rows and each index Payload cannot pose (a GIN,
 * a partial btree) is added to its table, each foreign key
 * takes the `ON DELETE` declared. A table, a column or a foreign key that does not exist throws:
 * a complement never fails in silence.
 */
export function schemaComplements(complements: readonly SchemaComplement[]): SchemaHook {
  return ({ extendTable, schema }) => {
    for (const complement of complements) {
      const table = schema.tables[complement.table]
      if (!table) throw new Error(`Complément du schéma : table ${complement.table} introuvable`)
      const indexes = complement.uniqueIndexes ?? []
      const plain = complement.indexes ?? []
      if (indexes.length || plain.length)
        extendTable({
          table,
          extraConfig: (columns) => ({
            ...Object.fromEntries(
              indexes.map((index) => [
                index.name,
                uniqueIndex(index.name)
                  .on(
                    ...(index.columns.map((name) =>
                      columnNamed(columns, name, complement.table),
                    ) as [PgColumn, ...PgColumn[]]),
                  )
                  .where(sql.raw(index.where)),
              ]),
            ),
            ...Object.fromEntries(
              plain.map((index) => [index.name, indexOf(index, columns, complement.table)]),
            ),
          }),
        })
      for (const { column, action } of complement.onDelete ?? []) {
        const foreignKey = inlineForeignKeys(table).find((one) =>
          foreignKeyColumns(one).includes(column),
        )
        if (!foreignKey)
          throw new Error(
            `Complément du schéma : aucune clé étrangère sur ${complement.table}.${column}`,
          )
        Reflect.set(foreignKey, 'onDelete', action)
      }
    }
    return schema
  }
}
