import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

// The deck reports (« Signaler ce deck », decks module): one row per notice, with its reason, the
// work and the contact for a copyright claim, and the editor's decision; the rows go with their
// deck. And the daily purge's job, whose slug joins the jobs' task enums. Written only by code: no
// column in the locked documents (migration 20261228_000600).
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_deck_reports_reason" AS ENUM('copyright', 'illegal', 'personal_data', 'other');
  CREATE TYPE "public"."enum_deck_reports_outcome" AS ENUM('hidden', 'dismissed');
  ALTER TYPE "public"."enum_payload_jobs_log_task_slug" ADD VALUE IF NOT EXISTS 'decks-reports-purge';
  ALTER TYPE "public"."enum_payload_jobs_task_slug" ADD VALUE IF NOT EXISTS 'decks-reports-purge';
  CREATE TABLE "deck_reports" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"deck_id" integer NOT NULL,
  	"reason" "enum_deck_reports_reason" NOT NULL,
  	"work" varchar,
  	"details" varchar,
  	"contact" varchar,
  	"settled_at" timestamp(3) with time zone,
  	"outcome" "enum_deck_reports_outcome",
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "deck_reports" ADD CONSTRAINT "deck_reports_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "deck_reports_deck_idx" ON "deck_reports" USING btree ("deck_id");
  CREATE INDEX "deck_reports_settled_at_idx" ON "deck_reports" USING btree ("settled_at");
  CREATE INDEX "deck_reports_updated_at_idx" ON "deck_reports" USING btree ("updated_at");
  CREATE INDEX "deck_reports_created_at_idx" ON "deck_reports" USING btree ("created_at");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // The job's own rows first: its slug would not cast to the narrowed enums. Each enum is then
  // recreated from its current values minus this slug, so the other tasks keep theirs, in order.
  await db.execute(sql`
  DELETE FROM "payload_jobs_log" WHERE "task_slug" = 'decks-reports-purge';
  DELETE FROM "payload_jobs" WHERE "task_slug" = 'decks-reports-purge';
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
          AND enumlabel <> 'decks-reports-purge';
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN task_slug SET DATA TYPE text', target.table_name);
      EXECUTE format('DROP TYPE public.%I', target.type_name);
      EXECUTE format('CREATE TYPE public.%I AS ENUM (%s)', target.type_name, labels);
      EXECUTE format(
        'ALTER TABLE public.%I ALTER COLUMN task_slug SET DATA TYPE public.%I USING task_slug::public.%I',
        target.table_name, target.type_name, target.type_name
      );
    END LOOP;
  END $$;
  DROP TABLE "deck_reports" CASCADE;
  DROP TYPE "public"."enum_deck_reports_reason";
  DROP TYPE "public"."enum_deck_reports_outcome";`)
}
