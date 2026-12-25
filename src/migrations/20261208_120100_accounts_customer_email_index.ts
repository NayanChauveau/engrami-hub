import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

// Customers read by their address (a message to several customers, the purge, an account
// deletion): one index (accounts module, audit of 8 December 2026).
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE INDEX IF NOT EXISTS "customers_email_idx" ON "customers" USING btree ("email");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DROP INDEX IF EXISTS "customers_email_idx";`)
}
