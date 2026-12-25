import type { MigrateDownArgs, MigrateUpArgs } from '@payloadcms/db-postgres'

// The review account of a store (accounts module, the kit's migration of the same name): Engrami has
// none (modules.accounts.reviewAccount is off in site.config.json), so its global, and its
// `review_account` table, are not in the configuration. This migration keeps the module's list of
// migrations whole and creates nothing; turning the review account on later goes with a migration
// of its own (pnpm db:migrate:create), which creates the table.

export function up(_: MigrateUpArgs): Promise<void> {
  return Promise.resolve()
}

export function down(_: MigrateDownArgs): Promise<void> {
  return Promise.resolve()
}
