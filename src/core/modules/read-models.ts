import type { CollectionConfig, GlobalConfig } from 'payload'

/**
 * Read models: tables a module keeps outside Payload, to read fast (a search, a catalogue), created
 * with their indexes by one of its migrations and rebuilt from its collections. The schema checks
 * (Payload's push, tests/migrations.integration.ts) leave them out, with their indexes, their row
 * security, the sequences they own and the extensions they use; in return, each one declared must exist once migrated.
 */
export interface ReadModels {
  /** The tables, in the base's own names (`public` schema): lowercase, digits and `_`. */
  tables: readonly string[]
  /** The PostgreSQL extensions they need (`pg_trgm`), created by the same migration. */
  extensions?: readonly string[]
}

const NAME = /^[a-z][a-z0-9_]{0,62}$/

/** The base's name of a Payload collection or global table (its dbName, or its slug snake-cased). */
export function payloadTableName(entry: Pick<CollectionConfig | GlobalConfig, 'slug' | 'dbName'>) {
  const name = typeof entry.dbName === 'string' ? entry.dbName : entry.slug
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[-\s]+/g, '_')
    .toLowerCase()
}

/**
 * Throws if a read model takes the name of a Payload table: a collection or a global, its relations
 * or translations, or Payload's own (`payload_…`); its versions (`_<name>_v`) start with `_`, which
 * no read model may. The schema checks would then leave out
 * a table Payload owns.
 */
export function assertReadModelNames(
  tables: readonly { table: string; module: string }[],
  collections: readonly Pick<CollectionConfig | GlobalConfig, 'slug' | 'dbName'>[],
) {
  const taken = new Set(
    collections.flatMap((entry) => {
      const name = payloadTableName(entry)
      return [name, `${name}_rels`, `${name}_locales`]
    }),
  )
  for (const { table, module } of tables) {
    if (table.startsWith('payload_') || taken.has(table))
      throw new Error(`Module ${module} : la table de lecture ${table} est une table de Payload`)
  }
}

/** Checks one module's declaration: names, each once. */
export function checkReadModels(module: string, readModels: ReadModels) {
  if (readModels.tables.length === 0) throw new Error(`Module ${module} : readModels sans table`)
  for (const name of [...readModels.tables, ...(readModels.extensions ?? [])])
    if (!NAME.test(name)) throw new Error(`Module ${module} : nom de readModels invalide ${name}`)
  if (new Set(readModels.tables).size !== readModels.tables.length)
    throw new Error(`Module ${module} : table de lecture déclarée deux fois`)
}

/**
 * The adapter's tablesFilter (drizzle-kit's patterns): every table but the read models. None
 * declared, no filter: the checks see every table.
 */
export function readModelTablesFilter(tables: readonly string[]): string[] | undefined {
  return tables.length ? tables.map((table) => `!${table}`) : undefined
}

/**
 * Whether the schema checks compare this table, under that filter: drizzle-kit keeps a table that
 * no negated pattern names (the filter holds only `!<table>`, plain names).
 */
export function comparedBySchemaChecks(table: string, filter: readonly string[] | undefined) {
  return !(filter ?? []).includes(`!${table}`)
}

/**
 * The sequences the read models own (a `serial` or identity column): drizzle-kit's filter keeps
 * tables out, not their sequences, which it would drop.
 */
export async function readModelSequences(
  query: (text: string, values: readonly string[]) => Promise<readonly { name: string }[]>,
  tables: readonly string[],
): Promise<string[]> {
  if (!tables.length) return []
  const rows = await query(
    `SELECT s.relname AS name FROM pg_class s
     JOIN pg_depend d ON d.classid = 'pg_class'::regclass AND d.objid = s.oid
     JOIN pg_class t ON t.oid = d.refobjid
     JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE s.relkind = 'S' AND d.deptype IN ('a', 'i') AND n.nspname = 'public'
       AND t.relname = ANY(string_to_array($1, ','))`,
    [tables.join(',')],
  )
  return rows.map((row) => row.name)
}

/** drizzle-kit's statements, less the drop of a sequence a read model owns. */
export function withoutReadModelSequences(
  statements: readonly string[],
  sequences: readonly string[],
): string[] {
  const dropped = new Set(sequences.map((name) => `DROP SEQUENCE "public"."${name}";`))
  return statements.filter((statement) => !dropped.has(statement.trim()))
}

/** The declared tables and extensions the migrated base does not have: a declaration hides nothing. */
export async function missingReadModels(
  query: (text: string, values: readonly string[]) => Promise<readonly { name: string }[]>,
  readModels: { tables: readonly string[]; extensions: readonly string[] },
): Promise<string[]> {
  const tables = readModels.tables.length
    ? await query(
        `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY(string_to_array($1, ','))`,
        [readModels.tables.join(',')],
      )
    : []
  const extensions = readModels.extensions.length
    ? await query(
        `SELECT extname AS name FROM pg_extension WHERE extname = ANY(string_to_array($1, ','))`,
        [readModels.extensions.join(',')],
      )
    : []
  const found = new Set([...tables, ...extensions].map((row) => row.name))
  return [
    ...readModels.tables.filter((name) => !found.has(name)).map((name) => `table ${name}`),
    ...readModels.extensions.filter((name) => !found.has(name)).map((name) => `extension ${name}`),
  ]
}
