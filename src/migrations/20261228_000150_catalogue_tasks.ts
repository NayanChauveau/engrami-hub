import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

// The catalogue's two jobs (decks module): their slugs join the jobs' task enums.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TYPE "public"."enum_payload_jobs_log_task_slug" ADD VALUE 'decks-catalogue-refresh';
  ALTER TYPE "public"."enum_payload_jobs_log_task_slug" ADD VALUE 'decks-catalogue-rebuild';
  ALTER TYPE "public"."enum_payload_jobs_task_slug" ADD VALUE 'decks-catalogue-refresh';
  ALTER TYPE "public"."enum_payload_jobs_task_slug" ADD VALUE 'decks-catalogue-rebuild';`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // The two jobs' own rows first: their slugs would not cast to the narrowed enums. Each enum is
  // then recreated from its current values minus these slugs, so the other tasks keep theirs.
  await db.execute(sql`
  DELETE FROM "payload_jobs_log" WHERE "task_slug" IN ('decks-catalogue-refresh', 'decks-catalogue-rebuild');
  DELETE FROM "payload_jobs" WHERE "task_slug" IN ('decks-catalogue-refresh', 'decks-catalogue-rebuild');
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
          AND enumlabel NOT IN ('decks-catalogue-refresh', 'decks-catalogue-rebuild');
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
