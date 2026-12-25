import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getPayload } from 'payload'
import { siteConfig } from './admin-menu'

const MIGRATIONS = 'src/migrations'

/** drizzle-kit's API, as Payload's Postgres adapter loads it for `migrate:create`. */
interface DrizzleKit {
  generateDrizzleJson(schema: unknown): Promise<object>
  generateMigration(before: object, after: object): Promise<string[]>
  upSnapshot?(snapshot: object): object
}

export interface SiteSchema {
  /** The schema of the site's Payload configuration, as drizzle-kit writes a snapshot. */
  after: object
  kit: DrizzleKit
}

/**
 * The site's schema, read from its Payload configuration without a database (`disableDBConnect`):
 * what `pnpm db:migrate:create` compares the latest snapshot to.
 */
export async function schemaOfSite(): Promise<SiteSchema> {
  const payload = await getPayload({ config: await siteConfig(), disableDBConnect: true })
  const db = payload.db as unknown as { schema: unknown; requireDrizzleKit(): DrizzleKit }
  const kit = db.requireDrizzleKit()
  return { after: await kit.generateDrizzleJson(db.schema), kit }
}

/** The newest snapshot of src/migrations (the one `migrate:create` reads), or none. */
export function latestSnapshot(): { file: string; snapshot: object } | null {
  if (!existsSync(MIGRATIONS)) return null
  const file = readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .reverse()[0]
  if (!file) return null
  return {
    file: join(MIGRATIONS, file),
    snapshot: JSON.parse(readFileSync(join(MIGRATIONS, file), 'utf8')) as object,
  }
}

/** The SQL `migrate:create` would write from this snapshot: none when it follows the schema. */
export async function migrationDrift({ after, kit }: SiteSchema, snapshot: object) {
  const version = (value: object) => Number(Reflect.get(value, 'version'))
  const before =
    kit.upSnapshot && version(snapshot) < version(after) ? kit.upSnapshot(snapshot) : snapshot
  return kit.generateMigration(before, after)
}
