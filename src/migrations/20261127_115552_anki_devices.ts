import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_device_authorizations_status" AS ENUM('pending', 'approved', 'denied', 'consumed');
  CREATE TABLE "device_authorizations" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"customer_id" integer,
  	"device_code_hash" varchar NOT NULL,
  	"user_code" varchar NOT NULL,
  	"device_name" varchar NOT NULL,
  	"expires_at" timestamp(3) with time zone NOT NULL,
  	"status" "enum_device_authorizations_status" NOT NULL,
  	"last_polled_at" timestamp(3) with time zone,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "device_tokens" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"customer_id" integer,
  	"token_hash" varchar NOT NULL,
  	"name" varchar NOT NULL,
  	"last_used_at" timestamp(3) with time zone,
  	"revoked_at" timestamp(3) with time zone,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "device_authorizations_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "device_tokens_id" integer;
  ALTER TABLE "device_authorizations" ADD CONSTRAINT "device_authorizations_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "device_tokens" ADD CONSTRAINT "device_tokens_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "device_authorizations_customer_idx" ON "device_authorizations" USING btree ("customer_id");
  CREATE UNIQUE INDEX "device_authorizations_device_code_hash_idx" ON "device_authorizations" USING btree ("device_code_hash");
  CREATE UNIQUE INDEX "device_authorizations_user_code_idx" ON "device_authorizations" USING btree ("user_code");
  CREATE INDEX "device_authorizations_expires_at_idx" ON "device_authorizations" USING btree ("expires_at");
  CREATE INDEX "device_authorizations_updated_at_idx" ON "device_authorizations" USING btree ("updated_at");
  CREATE INDEX "device_authorizations_created_at_idx" ON "device_authorizations" USING btree ("created_at");
  CREATE INDEX "device_tokens_customer_idx" ON "device_tokens" USING btree ("customer_id");
  CREATE UNIQUE INDEX "device_tokens_token_hash_idx" ON "device_tokens" USING btree ("token_hash");
  CREATE INDEX "device_tokens_revoked_at_idx" ON "device_tokens" USING btree ("revoked_at");
  CREATE INDEX "device_tokens_updated_at_idx" ON "device_tokens" USING btree ("updated_at");
  CREATE INDEX "device_tokens_created_at_idx" ON "device_tokens" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_device_authorizations_fk" FOREIGN KEY ("device_authorizations_id") REFERENCES "public"."device_authorizations"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_device_tokens_fk" FOREIGN KEY ("device_tokens_id") REFERENCES "public"."device_tokens"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_device_authorizations_id_idx" ON "payload_locked_documents_rels" USING btree ("device_authorizations_id");
  CREATE INDEX "payload_locked_documents_rels_device_tokens_id_idx" ON "payload_locked_documents_rels" USING btree ("device_tokens_id");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "device_authorizations" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "device_tokens" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_device_authorizations_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_device_tokens_fk";
  
  DROP INDEX "payload_locked_documents_rels_device_authorizations_id_idx";
  DROP INDEX "payload_locked_documents_rels_device_tokens_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "device_authorizations_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "device_tokens_id";
  DROP TABLE "device_authorizations";
  DROP TABLE "device_tokens";
  DROP TYPE "public"."enum_device_authorizations_status";`)
}
