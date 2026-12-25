import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_deck_stats_metric" AS ENUM('install', 'update', 'unknown', 'check', 'follows');
  ALTER TYPE "public"."enum_payload_jobs_log_task_slug" ADD VALUE 'decks-follows-snapshot';
  ALTER TYPE "public"."enum_payload_jobs_task_slug" ADD VALUE 'decks-follows-snapshot';
  CREATE TABLE "deck_stats" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"deck_id" integer NOT NULL,
  	"edition_id" integer NOT NULL,
  	"day" timestamp(3) with time zone NOT NULL,
  	"metric" "enum_deck_stats_metric" NOT NULL,
  	"count" numeric NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "deck_stats_id" integer;
  ALTER TABLE "deck_stats" ADD CONSTRAINT "deck_stats_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "deck_stats" ADD CONSTRAINT "deck_stats_edition_id_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "deck_stats_deck_idx" ON "deck_stats" USING btree ("deck_id");
  CREATE INDEX "deck_stats_edition_idx" ON "deck_stats" USING btree ("edition_id");
  CREATE INDEX "deck_stats_updated_at_idx" ON "deck_stats" USING btree ("updated_at");
  CREATE INDEX "deck_stats_created_at_idx" ON "deck_stats" USING btree ("created_at");
  CREATE UNIQUE INDEX "deck_edition_day_metric_idx" ON "deck_stats" USING btree ("deck_id","edition_id","day","metric");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_deck_stats_fk" FOREIGN KEY ("deck_stats_id") REFERENCES "public"."deck_stats"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_deck_stats_id_idx" ON "payload_locked_documents_rels" USING btree ("deck_stats_id");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // The snapshot's own jobs first: their slug would not cast to the narrowed enums. Each enum is then
  // recreated from its current values minus this slug, so the other tasks keep theirs, in order.
  await db.execute(sql`
   ALTER TABLE "deck_stats" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "deck_stats" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_deck_stats_fk";
  
  DELETE FROM "payload_jobs_log" WHERE "task_slug" = 'decks-follows-snapshot';
  DELETE FROM "payload_jobs" WHERE "task_slug" = 'decks-follows-snapshot';
  DO $$
  DECLARE
    target record;
    labels text;
  BEGIN
    FOR target IN
      SELECT * FROM (VALUES
        ('payload_jobs_log', 'enum_payload_jobs_log_task_slug'),
        ('payload_jobs', 'enum_payload_jobs_task_slug')
      ) AS t (table_name, type_name)
    LOOP
      SELECT string_agg(quote_literal(enumlabel), ', ' ORDER BY enumsortorder) INTO labels
        FROM pg_enum
        WHERE enumtypid = format('public.%I', target.type_name)::regtype
          AND enumlabel <> 'decks-follows-snapshot';
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN task_slug SET DATA TYPE text', target.table_name);
      EXECUTE format('DROP TYPE public.%I', target.type_name);
      EXECUTE format('CREATE TYPE public.%I AS ENUM (%s)', target.type_name, labels);
      EXECUTE format(
        'ALTER TABLE public.%I ALTER COLUMN task_slug SET DATA TYPE public.%I USING task_slug::public.%I',
        target.table_name, target.type_name, target.type_name
      );
    END LOOP;
  END $$;
  DROP INDEX "payload_locked_documents_rels_deck_stats_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "deck_stats_id";
  DROP TYPE "public"."enum_deck_stats_metric";`)
}
