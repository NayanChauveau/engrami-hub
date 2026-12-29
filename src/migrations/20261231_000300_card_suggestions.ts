import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

// A learner's suggested fix sent as a GitHub issue (« Suggérer une correction », decks module) and
// the accounts the editor forbade to suggest. Written only by code: no column in the locked
// documents (migration 20261228_000600). The new task slug is not used by this migration.

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_card_suggestions_outcome" AS ENUM('dismissed', 'blocked');
  ALTER TYPE "public"."enum_payload_jobs_log_task_slug" ADD VALUE 'decks-suggestions-purge' BEFORE 'decks-note-search-backfill';
  ALTER TYPE "public"."enum_payload_jobs_task_slug" ADD VALUE 'decks-suggestions-purge' BEFORE 'decks-note-search-backfill';
  CREATE TABLE "card_suggestions" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"deck_id" integer NOT NULL,
  	"edition" varchar NOT NULL,
  	"version" varchar NOT NULL,
  	"guid" varchar NOT NULL,
  	"field" varchar NOT NULL,
  	"customer_id" integer,
  	"issue_number" numeric,
  	"issue_url" varchar,
  	"report_token_hash" varchar NOT NULL,
  	"reported_at" timestamp(3) with time zone,
  	"report_note" varchar,
  	"settled_at" timestamp(3) with time zone,
  	"outcome" "enum_card_suggestions_outcome",
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "suggestion_blocks" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"customer_id" integer NOT NULL,
  	"reason" varchar NOT NULL,
  	"at" timestamp(3) with time zone NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "card_suggestions" ADD CONSTRAINT "card_suggestions_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "card_suggestions" ADD CONSTRAINT "card_suggestions_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "suggestion_blocks" ADD CONSTRAINT "suggestion_blocks_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "card_suggestions_deck_idx" ON "card_suggestions" USING btree ("deck_id");
  CREATE INDEX "card_suggestions_customer_idx" ON "card_suggestions" USING btree ("customer_id");
  CREATE INDEX "card_suggestions_report_token_hash_idx" ON "card_suggestions" USING btree ("report_token_hash");
  CREATE INDEX "card_suggestions_reported_at_idx" ON "card_suggestions" USING btree ("reported_at");
  CREATE INDEX "card_suggestions_updated_at_idx" ON "card_suggestions" USING btree ("updated_at");
  CREATE INDEX "card_suggestions_created_at_idx" ON "card_suggestions" USING btree ("created_at");
  CREATE UNIQUE INDEX "suggestion_blocks_customer_idx" ON "suggestion_blocks" USING btree ("customer_id");
  CREATE INDEX "suggestion_blocks_updated_at_idx" ON "suggestion_blocks" USING btree ("updated_at");
  CREATE INDEX "suggestion_blocks_created_at_idx" ON "suggestion_blocks" USING btree ("created_at");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "card_suggestions" CASCADE;
  DROP TABLE "suggestion_blocks" CASCADE;
  DELETE FROM "payload_jobs_log" WHERE "task_slug" = 'decks-suggestions-purge';
  DELETE FROM "payload_jobs" WHERE "task_slug" = 'decks-suggestions-purge';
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
          AND enumlabel <> 'decks-suggestions-purge';
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN task_slug SET DATA TYPE text', target.table_name);
      EXECUTE format('DROP TYPE public.%I', target.type_name);
      EXECUTE format('CREATE TYPE public.%I AS ENUM (%s)', target.type_name, labels);
      EXECUTE format(
        'ALTER TABLE public.%I ALTER COLUMN task_slug SET DATA TYPE public.%I USING task_slug::public.%I',
        target.table_name, target.type_name, target.type_name
      );
    END LOOP;
  END $$;
  DROP TYPE "public"."enum_card_suggestions_outcome";`)
}
