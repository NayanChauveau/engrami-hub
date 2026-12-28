import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

// The content fingerprint of a version (decks module, `versions.content_sha256`, domain/content.ts):
// a publish whose content equals the edition's latest version is answered `unchanged`.
// Nullable: versions received before it have none, and the next publish of their edition is
// recorded as before (a new version), which then carries one.

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "versions" ADD COLUMN "content_sha256" varchar;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "versions" DROP COLUMN "content_sha256";`)
}
