import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

// The note search index (decks module): one row per note of each edition's latest version (with its fields' stored HTML), and the
// notetypes those notes use for the card preview, filled
// at publish time, so the suggestion page finds a note without parsing a deck.json. A plain table
// outside Payload's schema (like the catalogue's read model, 20261228_000100): its text is folded
// in TypeScript, and a trigram index serves the per-word LIKE. And the backfill job's slug, which
// joins the jobs' task enums (queued by the next migration: a new enum value cannot be used in the
// transaction that adds it).
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE EXTENSION IF NOT EXISTS pg_trgm;

  CREATE TABLE IF NOT EXISTS "decks_note_search" (
    "edition" integer NOT NULL REFERENCES "editions"("id") ON DELETE CASCADE,
    "guid" text NOT NULL,
    "notetype" text NOT NULL,
    "search" text NOT NULL,
    "label" text NOT NULL,
    "fields" jsonb NOT NULL DEFAULT '[]'::jsonb,
    PRIMARY KEY ("edition", "guid")
  );
  CREATE TABLE IF NOT EXISTS "decks_note_search_notetypes" (
    "edition" integer NOT NULL REFERENCES "editions"("id") ON DELETE CASCADE,
    "id" text NOT NULL,
    "notetype" jsonb NOT NULL,
    PRIMARY KEY ("edition", "id")
  );
  CREATE INDEX IF NOT EXISTS "decks_note_search_search_trgm_idx" ON "decks_note_search" USING gin ("search" gin_trgm_ops);

  ALTER TYPE "public"."enum_payload_jobs_log_task_slug" ADD VALUE IF NOT EXISTS 'decks-note-search-backfill';
  ALTER TYPE "public"."enum_payload_jobs_task_slug" ADD VALUE IF NOT EXISTS 'decks-note-search-backfill';`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // The jobs' own rows first, then each enum recreated without the slug (as 20261228_000150).
  await db.execute(sql`
  DROP TABLE IF EXISTS "decks_note_search_notetypes";
  DROP TABLE IF EXISTS "decks_note_search";
  DELETE FROM "payload_jobs_log" WHERE "task_slug" = 'decks-note-search-backfill';
  DELETE FROM "payload_jobs" WHERE "task_slug" = 'decks-note-search-backfill';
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
          AND enumlabel <> 'decks-note-search-backfill';
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN task_slug SET DATA TYPE text', target.table_name);
      EXECUTE format('DROP TYPE public.%I', target.type_name);
      EXECUTE format('CREATE TYPE public.%I AS ENUM (%s)', target.type_name, labels);
      EXECUTE format(
        'ALTER TABLE public.%I ALTER COLUMN task_slug SET DATA TYPE public.%I USING task_slug::public.%I',
        target.table_name, target.type_name, target.type_name
      );
    END LOOP;
  END $$;`)
}
