import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_authors_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_editions_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_versions_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_rating_reports_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_deck_tags_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_tag_proposals_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_deck_tag_blocks_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_device_authorizations_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_device_tokens_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_follows_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_deck_stats_fk";
  
  DROP INDEX "payload_locked_documents_rels_authors_id_idx";
  DROP INDEX "payload_locked_documents_rels_editions_id_idx";
  DROP INDEX "payload_locked_documents_rels_versions_id_idx";
  DROP INDEX "payload_locked_documents_rels_rating_reports_id_idx";
  DROP INDEX "payload_locked_documents_rels_deck_tags_id_idx";
  DROP INDEX "payload_locked_documents_rels_tag_proposals_id_idx";
  DROP INDEX "payload_locked_documents_rels_deck_tag_blocks_id_idx";
  DROP INDEX "payload_locked_documents_rels_device_authorizations_id_idx";
  DROP INDEX "payload_locked_documents_rels_device_tokens_id_idx";
  DROP INDEX "payload_locked_documents_rels_follows_id_idx";
  DROP INDEX "payload_locked_documents_rels_deck_stats_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "authors_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "editions_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "versions_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "rating_reports_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "deck_tags_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "tag_proposals_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "deck_tag_blocks_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "device_authorizations_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "device_tokens_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "follows_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "deck_stats_id";`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "authors_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "editions_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "versions_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "rating_reports_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "deck_tags_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "tag_proposals_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "deck_tag_blocks_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "device_authorizations_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "device_tokens_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "follows_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "deck_stats_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_authors_fk" FOREIGN KEY ("authors_id") REFERENCES "public"."authors"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_editions_fk" FOREIGN KEY ("editions_id") REFERENCES "public"."editions"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_versions_fk" FOREIGN KEY ("versions_id") REFERENCES "public"."versions"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_rating_reports_fk" FOREIGN KEY ("rating_reports_id") REFERENCES "public"."rating_reports"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_deck_tags_fk" FOREIGN KEY ("deck_tags_id") REFERENCES "public"."deck_tags"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_tag_proposals_fk" FOREIGN KEY ("tag_proposals_id") REFERENCES "public"."tag_proposals"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_deck_tag_blocks_fk" FOREIGN KEY ("deck_tag_blocks_id") REFERENCES "public"."deck_tag_blocks"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_device_authorizations_fk" FOREIGN KEY ("device_authorizations_id") REFERENCES "public"."device_authorizations"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_device_tokens_fk" FOREIGN KEY ("device_tokens_id") REFERENCES "public"."device_tokens"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_follows_fk" FOREIGN KEY ("follows_id") REFERENCES "public"."follows"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_deck_stats_fk" FOREIGN KEY ("deck_stats_id") REFERENCES "public"."deck_stats"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_authors_id_idx" ON "payload_locked_documents_rels" USING btree ("authors_id");
  CREATE INDEX "payload_locked_documents_rels_editions_id_idx" ON "payload_locked_documents_rels" USING btree ("editions_id");
  CREATE INDEX "payload_locked_documents_rels_versions_id_idx" ON "payload_locked_documents_rels" USING btree ("versions_id");
  CREATE INDEX "payload_locked_documents_rels_rating_reports_id_idx" ON "payload_locked_documents_rels" USING btree ("rating_reports_id");
  CREATE INDEX "payload_locked_documents_rels_deck_tags_id_idx" ON "payload_locked_documents_rels" USING btree ("deck_tags_id");
  CREATE INDEX "payload_locked_documents_rels_tag_proposals_id_idx" ON "payload_locked_documents_rels" USING btree ("tag_proposals_id");
  CREATE INDEX "payload_locked_documents_rels_deck_tag_blocks_id_idx" ON "payload_locked_documents_rels" USING btree ("deck_tag_blocks_id");
  CREATE INDEX "payload_locked_documents_rels_device_authorizations_id_idx" ON "payload_locked_documents_rels" USING btree ("device_authorizations_id");
  CREATE INDEX "payload_locked_documents_rels_device_tokens_id_idx" ON "payload_locked_documents_rels" USING btree ("device_tokens_id");
  CREATE INDEX "payload_locked_documents_rels_follows_id_idx" ON "payload_locked_documents_rels" USING btree ("follows_id");
  CREATE INDEX "payload_locked_documents_rels_deck_stats_id_idx" ON "payload_locked_documents_rels" USING btree ("deck_stats_id");`)
}
