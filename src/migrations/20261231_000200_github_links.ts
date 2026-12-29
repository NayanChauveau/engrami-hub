import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

// The link of a deck to its GitHub repository (« Recevoir les corrections », decks module) and the
// linking states of the round trip through the Engrami GitHub App. Written only by code: no column
// in the locked documents (migration 20261228_000600).
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_deck_github_links_broken" AS ENUM('uninstalled', 'issues_disabled');
  CREATE TABLE "deck_github_links" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"deck_id" integer NOT NULL,
  	"installation" numeric NOT NULL,
  	"repository_id" numeric NOT NULL,
  	"owner" varchar NOT NULL,
  	"name" varchar NOT NULL,
  	"owner_id" numeric NOT NULL,
  	"default_branch" varchar NOT NULL,
  	"private" boolean DEFAULT false,
  	"linked_at" timestamp(3) with time zone NOT NULL,
  	"linked_by_id" integer,
  	"broken" "enum_deck_github_links_broken",
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "github_link_states" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"token_hash" varchar NOT NULL,
  	"customer_id" integer NOT NULL,
  	"deck_id" integer NOT NULL,
  	"expires_at" timestamp(3) with time zone NOT NULL,
  	"used_at" timestamp(3) with time zone,
  	"picked_at" timestamp(3) with time zone,
  	"repositories" jsonb,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "deck_github_links" ADD CONSTRAINT "deck_github_links_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "deck_github_links" ADD CONSTRAINT "deck_github_links_linked_by_id_customers_id_fk" FOREIGN KEY ("linked_by_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "github_link_states" ADD CONSTRAINT "github_link_states_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "github_link_states" ADD CONSTRAINT "github_link_states_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;
  CREATE UNIQUE INDEX "deck_github_links_deck_idx" ON "deck_github_links" USING btree ("deck_id");
  CREATE INDEX "deck_github_links_linked_by_idx" ON "deck_github_links" USING btree ("linked_by_id");
  CREATE INDEX "deck_github_links_updated_at_idx" ON "deck_github_links" USING btree ("updated_at");
  CREATE INDEX "deck_github_links_created_at_idx" ON "deck_github_links" USING btree ("created_at");
  CREATE UNIQUE INDEX "github_link_states_token_hash_idx" ON "github_link_states" USING btree ("token_hash");
  CREATE INDEX "github_link_states_customer_idx" ON "github_link_states" USING btree ("customer_id");
  CREATE INDEX "github_link_states_deck_idx" ON "github_link_states" USING btree ("deck_id");
  CREATE INDEX "github_link_states_expires_at_idx" ON "github_link_states" USING btree ("expires_at");
  CREATE INDEX "github_link_states_updated_at_idx" ON "github_link_states" USING btree ("updated_at");
  CREATE INDEX "github_link_states_created_at_idx" ON "github_link_states" USING btree ("created_at");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "deck_github_links" CASCADE;
  DROP TABLE "github_link_states" CASCADE;
  DROP TYPE "public"."enum_deck_github_links_broken";`)
}
