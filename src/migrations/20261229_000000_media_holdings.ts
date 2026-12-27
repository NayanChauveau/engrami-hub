import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * The backfill: every file of every version becomes a holding of its deck's author, referenced,
 * each distinct sha256 once per author (the largest size if two versions disagree). An entry whose
 * sha256 is not 64 lowercase hex is skipped. Idempotent: an existing (author, sha256) row is kept.
 */
export const backfillHoldingsSql = sql`
  INSERT INTO media_holdings (author_id, sha256, size, referenced, last_seen_at, created_at, updated_at)
  SELECT DISTINCT ON (d.author_id, f.value->>'sha256')
    d.author_id, f.value->>'sha256', (f.value->>'size')::numeric, true, now(), now(), now()
  FROM versions v
  JOIN editions e ON e.id = v.edition_id
  JOIN decks d ON d.id = e.deck_id
  CROSS JOIN LATERAL jsonb_each(v.files) AS f(name, value)
  WHERE d.author_id IS NOT NULL AND jsonb_typeof(v.files) = 'object'
    AND f.value->>'sha256' ~ '^[0-9a-f]{64}$' AND f.value->>'size' IS NOT NULL
  ORDER BY d.author_id, f.value->>'sha256', (f.value->>'size')::numeric DESC
  ON CONFLICT (author_id, sha256) DO NOTHING`

// The media holdings (decks module): which author holds which file, one row per (author, sha256),
// then filled from the existing versions; and the daily media collection's job, whose slug joins
// the jobs' task enums. Hidden and written only by code: no column in the locked documents
// (migration 20261228_000600).
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_payload_jobs_log_task_slug" ADD VALUE IF NOT EXISTS 'decks-media-gc';
  ALTER TYPE "public"."enum_payload_jobs_task_slug" ADD VALUE IF NOT EXISTS 'decks-media-gc';
  CREATE TABLE "media_holdings" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"author_id" integer NOT NULL,
  	"sha256" varchar NOT NULL,
  	"size" numeric NOT NULL,
  	"referenced" boolean DEFAULT false NOT NULL,
  	"last_seen_at" timestamp(3) with time zone NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "media_holdings" ADD CONSTRAINT "media_holdings_author_id_authors_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."authors"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "media_holdings_author_idx" ON "media_holdings" USING btree ("author_id");
  CREATE INDEX "media_holdings_sha256_idx" ON "media_holdings" USING btree ("sha256");
  CREATE INDEX "media_holdings_updated_at_idx" ON "media_holdings" USING btree ("updated_at");
  CREATE INDEX "media_holdings_created_at_idx" ON "media_holdings" USING btree ("created_at");
  CREATE UNIQUE INDEX "author_sha256_idx" ON "media_holdings" USING btree ("author_id","sha256");`)
  await db.execute(backfillHoldingsSql)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // The job's own rows first: its slug would not cast to the narrowed enums. Each enum is then
  // recreated from its current values minus this slug, so the other tasks keep theirs, in order.
  await db.execute(sql`
  DELETE FROM "payload_jobs_log" WHERE "task_slug" = 'decks-media-gc';
  DELETE FROM "payload_jobs" WHERE "task_slug" = 'decks-media-gc';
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
          AND enumlabel <> 'decks-media-gc';
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN task_slug SET DATA TYPE text', target.table_name);
      EXECUTE format('DROP TYPE public.%I', target.type_name);
      EXECUTE format('CREATE TYPE public.%I AS ENUM (%s)', target.type_name, labels);
      EXECUTE format(
        'ALTER TABLE public.%I ALTER COLUMN task_slug SET DATA TYPE public.%I USING task_slug::public.%I',
        target.table_name, target.type_name, target.type_name
      );
    END LOOP;
  END $$;
  DROP TABLE "media_holdings" CASCADE;`)
}
