import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

// Sessions, devices and the security journal (accounts module, the sign-in architecture, doc 71, K3).
// Written by hand like the auth schema's (20261125_150000), from the fields Better Auth reads in
// adapters/better-auth/devices.ts (SESSION_FIELDS, the plugin's `securityEvent`); the integration
// test (tests/accounts.integration.ts) checks that Better Auth finds nothing left to create.
// - The session's client (`app`, `web`) and device label (CPT-102, CPT-103).
// - Its network address is no longer kept: the ones kept so far go.
// - The journal: one row per event, never an address nor any content; it goes with its user.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "auth"."session" ADD COLUMN "client" text;

  ALTER TABLE "auth"."session" ADD COLUMN "device" text;

  UPDATE "auth"."session" SET "ipAddress" = NULL WHERE "ipAddress" IS NOT NULL;

  CREATE TABLE "auth"."securityEvent" ("id" text NOT NULL PRIMARY KEY, "userId" text NOT NULL REFERENCES "auth"."user" ("id") ON DELETE CASCADE, "kind" text NOT NULL, "method" text, "client" text, "device" text, "createdAt" timestamptz NOT NULL);

  CREATE INDEX "securityEvent_userId_idx" ON "auth"."securityEvent" ("userId");

  CREATE INDEX "securityEvent_createdAt_idx" ON "auth"."securityEvent" ("createdAt");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE IF EXISTS "auth"."securityEvent";

  ALTER TABLE "auth"."session" DROP COLUMN IF EXISTS "device";

  ALTER TABLE "auth"."session" DROP COLUMN IF EXISTS "client";`)
}
