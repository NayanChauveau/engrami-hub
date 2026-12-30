import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

// Verified publishing from GitHub (decks module): the link's settings, the short-lived publish
// sessions (`ens_` token hash, OIDC `jti`, provenance, revocation mark) and the provenance of a
// version. Written only by code. The links made before this (by Suggest a fix) were made to
// receive suggestions: they keep `suggestions` on, with `publishing` off, the recorded default
// branch and `deck.yml`; a new link starts with publishing on and suggestions off (the store's
// `save`). `publish_branch` is added empty, filled, then made NOT NULL, as the generated schema
// has it.

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "deck_publish_sessions" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"deck_id" integer NOT NULL,
  	"token_hash" varchar NOT NULL,
  	"jti" varchar NOT NULL,
  	"expires_at" timestamp(3) with time zone NOT NULL,
  	"revoked_at" timestamp(3) with time zone,
  	"source_repository_id" numeric NOT NULL,
  	"source_repository" varchar NOT NULL,
  	"source_private" boolean DEFAULT false NOT NULL,
  	"source_sha" varchar NOT NULL,
  	"source_ref" varchar NOT NULL,
  	"source_workflow_ref" varchar NOT NULL,
  	"source_run_url" varchar NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "versions" ADD COLUMN "source_repository_id" numeric;
  ALTER TABLE "versions" ADD COLUMN "source_repository" varchar;
  ALTER TABLE "versions" ADD COLUMN "source_private" boolean;
  ALTER TABLE "versions" ADD COLUMN "source_sha" varchar;
  ALTER TABLE "versions" ADD COLUMN "source_ref" varchar;
  ALTER TABLE "versions" ADD COLUMN "source_workflow_ref" varchar;
  ALTER TABLE "versions" ADD COLUMN "source_run_url" varchar;
  ALTER TABLE "deck_github_links" ADD COLUMN "suggestions" boolean DEFAULT false;
  ALTER TABLE "deck_github_links" ADD COLUMN "publishing" boolean DEFAULT false;
  ALTER TABLE "deck_github_links" ADD COLUMN "publish_branch" varchar;
  ALTER TABLE "deck_github_links" ADD COLUMN "publish_workflow" varchar DEFAULT 'deck.yml' NOT NULL;
  ALTER TABLE "deck_github_links" ADD COLUMN "last_verified_publish_at" timestamp(3) with time zone;
  UPDATE "deck_github_links" SET "suggestions" = true, "publishing" = false,
    "publish_branch" = "default_branch", "publish_workflow" = 'deck.yml';
  ALTER TABLE "deck_github_links" ALTER COLUMN "publish_branch" SET NOT NULL;
  ALTER TABLE "deck_publish_sessions" ADD CONSTRAINT "deck_publish_sessions_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "deck_publish_sessions_deck_idx" ON "deck_publish_sessions" USING btree ("deck_id");
  CREATE UNIQUE INDEX "deck_publish_sessions_token_hash_idx" ON "deck_publish_sessions" USING btree ("token_hash");
  CREATE UNIQUE INDEX "deck_publish_sessions_jti_idx" ON "deck_publish_sessions" USING btree ("jti");
  CREATE INDEX "deck_publish_sessions_expires_at_idx" ON "deck_publish_sessions" USING btree ("expires_at");
  CREATE INDEX "deck_publish_sessions_updated_at_idx" ON "deck_publish_sessions" USING btree ("updated_at");
  CREATE INDEX "deck_publish_sessions_created_at_idx" ON "deck_publish_sessions" USING btree ("created_at");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "deck_publish_sessions" CASCADE;
  ALTER TABLE "versions" DROP COLUMN "source_repository_id";
  ALTER TABLE "versions" DROP COLUMN "source_repository";
  ALTER TABLE "versions" DROP COLUMN "source_private";
  ALTER TABLE "versions" DROP COLUMN "source_sha";
  ALTER TABLE "versions" DROP COLUMN "source_ref";
  ALTER TABLE "versions" DROP COLUMN "source_workflow_ref";
  ALTER TABLE "versions" DROP COLUMN "source_run_url";
  ALTER TABLE "deck_github_links" DROP COLUMN "suggestions";
  ALTER TABLE "deck_github_links" DROP COLUMN "publishing";
  ALTER TABLE "deck_github_links" DROP COLUMN "publish_branch";
  ALTER TABLE "deck_github_links" DROP COLUMN "publish_workflow";
  ALTER TABLE "deck_github_links" DROP COLUMN "last_verified_publish_at";`)
}
