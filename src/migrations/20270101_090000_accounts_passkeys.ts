import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

// Passkeys (accounts module, the sign-in architecture, doc 71, K4; CPT-098 to CPT-101, CPT-103).
// Written by hand like the auth schema's (20261125_150000), from the fields Better Auth reads: the
// passkey plugin's (@better-auth/passkey) and `lastUsedAt` of adapters/better-auth/passkeys.ts; the
// integration test (tests/accounts.integration.ts) checks that Better Auth finds nothing left to
// create. Only the public key is kept; a passkey goes with its user (CPT-010, cascade).
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "auth"."passkey" ("id" text NOT NULL PRIMARY KEY, "name" text, "publicKey" text NOT NULL, "userId" text NOT NULL REFERENCES "auth"."user" ("id") ON DELETE CASCADE, "credentialID" text NOT NULL, "counter" integer NOT NULL, "deviceType" text NOT NULL, "backedUp" boolean NOT NULL, "transports" text, "createdAt" timestamptz, "aaguid" text, "lastUsedAt" timestamptz);

  CREATE INDEX "passkey_userId_idx" ON "auth"."passkey" ("userId");

  CREATE INDEX "passkey_credentialID_idx" ON "auth"."passkey" ("credentialID");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE IF EXISTS "auth"."passkey";`)
}
