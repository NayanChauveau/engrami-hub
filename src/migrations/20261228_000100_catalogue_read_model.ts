import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

// The catalogue read model (decks module): plain PostgreSQL tables outside Payload's schema, so
// the Payload snapshot stays identical to the previous one. One row per approved deck, rebuilt
// from the collections at any time; GIN, trigram and ICU indexes, each sort ending with `deck`.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE EXTENSION IF NOT EXISTS pg_trgm;

  CREATE TABLE IF NOT EXISTS "catalogue_entries" (
    "deck" integer PRIMARY KEY REFERENCES "decks"("id") ON DELETE CASCADE,
    "handle" text NOT NULL,
    "deck_id" text NOT NULL,
    "name" text NOT NULL,
    "name_key" text COLLATE "und-x-icu" NOT NULL,
    "description" text,
    "icon" text,
    "license" text,
    "homepage" text,
    "editions" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "languages" text[] NOT NULL DEFAULT '{}',
    "tags" text[] NOT NULL DEFAULT '{}',
    "notes" integer NOT NULL DEFAULT 0,
    "size" bigint NOT NULL DEFAULT 0,
    "followers" integer NOT NULL DEFAULT 0,
    "active_followers" integer NOT NULL DEFAULT 0,
    "rating_count" integer NOT NULL DEFAULT 0,
    "rating_avg" numeric NOT NULL DEFAULT 0,
    "rating_bayes" numeric NOT NULL DEFAULT 0,
    "created_at" timestamptz NOT NULL,
    "updated_at" timestamptz NOT NULL,
    "score" double precision NOT NULL DEFAULT 0,
    "search" tsvector NOT NULL,
    "search_text" text NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS "tag_counts" (
    "tag" text PRIMARY KEY,
    "label" text NOT NULL,
    "decks" integer NOT NULL DEFAULT 0,
    "followers" integer NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS "catalogue_meta" (
    "key" text PRIMARY KEY,
    "value" jsonb NOT NULL
  );

  CREATE INDEX IF NOT EXISTS "catalogue_entries_tags_idx" ON "catalogue_entries" USING gin ("tags");
  CREATE INDEX IF NOT EXISTS "catalogue_entries_languages_idx" ON "catalogue_entries" USING gin ("languages");
  CREATE INDEX IF NOT EXISTS "catalogue_entries_search_idx" ON "catalogue_entries" USING gin ("search");
  CREATE INDEX IF NOT EXISTS "catalogue_entries_search_text_trgm_idx" ON "catalogue_entries" USING gin ("search_text" gin_trgm_ops);
  CREATE INDEX IF NOT EXISTS "catalogue_entries_license_idx" ON "catalogue_entries" USING btree ("license");
  CREATE INDEX IF NOT EXISTS "catalogue_entries_score_idx" ON "catalogue_entries" USING btree ("score" DESC, "deck" DESC);
  CREATE INDEX IF NOT EXISTS "catalogue_entries_followers_idx" ON "catalogue_entries" USING btree ("followers" DESC, "deck" DESC);
  CREATE INDEX IF NOT EXISTS "catalogue_entries_rating_bayes_idx" ON "catalogue_entries" USING btree ("rating_bayes" DESC, "deck" DESC);
  CREATE INDEX IF NOT EXISTS "catalogue_entries_created_at_idx" ON "catalogue_entries" USING btree ("created_at" DESC, "deck" DESC);
  CREATE INDEX IF NOT EXISTS "catalogue_entries_updated_at_idx" ON "catalogue_entries" USING btree ("updated_at" DESC, "deck" DESC);
  CREATE INDEX IF NOT EXISTS "catalogue_entries_name_key_idx" ON "catalogue_entries" USING btree ("name_key", "deck");
  CREATE INDEX IF NOT EXISTS "catalogue_entries_size_idx" ON "catalogue_entries" USING btree ("size", "deck");`)
}

// The extension stays: other objects may rely on it, and creating it is idempotent.
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DROP TABLE IF EXISTS "catalogue_meta";
  DROP TABLE IF EXISTS "tag_counts";
  DROP TABLE IF EXISTS "catalogue_entries";`)
}
