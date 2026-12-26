import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_deck_tags_source" AS ENUM('author', 'community');
  CREATE TABLE "tags" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"slug" varchar NOT NULL,
  	"label" varchar NOT NULL,
  	"merged_into_id" integer,
  	"banned_at" timestamp(3) with time zone,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "deck_tags" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"deck_id" integer NOT NULL,
  	"tag_id" integer NOT NULL,
  	"source" "enum_deck_tags_source" DEFAULT 'author' NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "tag_proposals" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"deck_id" integer NOT NULL,
  	"tag_id" integer NOT NULL,
  	"customer_id" integer NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "deck_tag_blocks" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"deck_id" integer NOT NULL,
  	"tag_id" integer NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "tags_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "deck_tags_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "tag_proposals_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "deck_tag_blocks_id" integer;
  ALTER TABLE "tags" ADD CONSTRAINT "tags_merged_into_id_tags_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."tags"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "deck_tags" ADD CONSTRAINT "deck_tags_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "deck_tags" ADD CONSTRAINT "deck_tags_tag_id_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "tag_proposals" ADD CONSTRAINT "tag_proposals_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "tag_proposals" ADD CONSTRAINT "tag_proposals_tag_id_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "tag_proposals" ADD CONSTRAINT "tag_proposals_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "deck_tag_blocks" ADD CONSTRAINT "deck_tag_blocks_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "deck_tag_blocks" ADD CONSTRAINT "deck_tag_blocks_tag_id_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action;
  CREATE UNIQUE INDEX "tags_slug_idx" ON "tags" USING btree ("slug");
  CREATE INDEX "tags_merged_into_idx" ON "tags" USING btree ("merged_into_id");
  CREATE INDEX "tags_updated_at_idx" ON "tags" USING btree ("updated_at");
  CREATE INDEX "tags_created_at_idx" ON "tags" USING btree ("created_at");
  CREATE INDEX "deck_tags_deck_idx" ON "deck_tags" USING btree ("deck_id");
  CREATE INDEX "deck_tags_tag_idx" ON "deck_tags" USING btree ("tag_id");
  CREATE INDEX "deck_tags_updated_at_idx" ON "deck_tags" USING btree ("updated_at");
  CREATE INDEX "deck_tags_created_at_idx" ON "deck_tags" USING btree ("created_at");
  CREATE UNIQUE INDEX "deck_tag_idx" ON "deck_tags" USING btree ("deck_id","tag_id");
  CREATE INDEX "tag_proposals_deck_idx" ON "tag_proposals" USING btree ("deck_id");
  CREATE INDEX "tag_proposals_tag_idx" ON "tag_proposals" USING btree ("tag_id");
  CREATE INDEX "tag_proposals_customer_idx" ON "tag_proposals" USING btree ("customer_id");
  CREATE INDEX "tag_proposals_updated_at_idx" ON "tag_proposals" USING btree ("updated_at");
  CREATE INDEX "tag_proposals_created_at_idx" ON "tag_proposals" USING btree ("created_at");
  CREATE UNIQUE INDEX "deck_tag_customer_idx" ON "tag_proposals" USING btree ("deck_id","tag_id","customer_id");
  CREATE INDEX "deck_tag_blocks_deck_idx" ON "deck_tag_blocks" USING btree ("deck_id");
  CREATE INDEX "deck_tag_blocks_tag_idx" ON "deck_tag_blocks" USING btree ("tag_id");
  CREATE INDEX "deck_tag_blocks_updated_at_idx" ON "deck_tag_blocks" USING btree ("updated_at");
  CREATE INDEX "deck_tag_blocks_created_at_idx" ON "deck_tag_blocks" USING btree ("created_at");
  CREATE UNIQUE INDEX "deck_tag_1_idx" ON "deck_tag_blocks" USING btree ("deck_id","tag_id");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_tags_fk" FOREIGN KEY ("tags_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_deck_tags_fk" FOREIGN KEY ("deck_tags_id") REFERENCES "public"."deck_tags"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_tag_proposals_fk" FOREIGN KEY ("tag_proposals_id") REFERENCES "public"."tag_proposals"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_deck_tag_blocks_fk" FOREIGN KEY ("deck_tag_blocks_id") REFERENCES "public"."deck_tag_blocks"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_tags_id_idx" ON "payload_locked_documents_rels" USING btree ("tags_id");
  CREATE INDEX "payload_locked_documents_rels_deck_tags_id_idx" ON "payload_locked_documents_rels" USING btree ("deck_tags_id");
  CREATE INDEX "payload_locked_documents_rels_tag_proposals_id_idx" ON "payload_locked_documents_rels" USING btree ("tag_proposals_id");
  CREATE INDEX "payload_locked_documents_rels_deck_tag_blocks_id_idx" ON "payload_locked_documents_rels" USING btree ("deck_tag_blocks_id");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "tags" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "deck_tags" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "tag_proposals" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "deck_tag_blocks" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "tags" CASCADE;
  DROP TABLE "deck_tags" CASCADE;
  DROP TABLE "tag_proposals" CASCADE;
  DROP TABLE "deck_tag_blocks" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_tags_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_deck_tags_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_tag_proposals_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_deck_tag_blocks_fk";
  
  DROP INDEX "payload_locked_documents_rels_tags_id_idx";
  DROP INDEX "payload_locked_documents_rels_deck_tags_id_idx";
  DROP INDEX "payload_locked_documents_rels_tag_proposals_id_idx";
  DROP INDEX "payload_locked_documents_rels_deck_tag_blocks_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "tags_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "deck_tags_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "tag_proposals_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "deck_tag_blocks_id";
  DROP TYPE "public"."enum_deck_tags_source";`)
}
