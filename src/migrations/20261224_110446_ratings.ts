import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_rating_reports_reason" AS ENUM('spam', 'offensive', 'other');
  CREATE TABLE "ratings" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"subject_id" integer NOT NULL,
  	"person_id" integer,
  	"name_id" integer NOT NULL,
  	"stars" numeric NOT NULL,
  	"body" varchar,
  	"answer" varchar,
  	"answered_at" timestamp(3) with time zone,
  	"hidden" boolean DEFAULT false,
  	"hidden_reason" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "rating_reports" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"rating_id" integer NOT NULL,
  	"person_id" integer NOT NULL,
  	"reason" "enum_rating_reports_reason" NOT NULL,
  	"note" varchar,
  	"handled_at" timestamp(3) with time zone,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "ratings_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "rating_reports_id" integer;
  ALTER TABLE "ratings" ADD CONSTRAINT "ratings_subject_id_decks_id_fk" FOREIGN KEY ("subject_id") REFERENCES "public"."decks"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "ratings" ADD CONSTRAINT "ratings_person_id_customers_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "ratings" ADD CONSTRAINT "ratings_name_id_authors_id_fk" FOREIGN KEY ("name_id") REFERENCES "public"."authors"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "rating_reports" ADD CONSTRAINT "rating_reports_rating_id_ratings_id_fk" FOREIGN KEY ("rating_id") REFERENCES "public"."ratings"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "rating_reports" ADD CONSTRAINT "rating_reports_person_id_customers_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "ratings_subject_idx" ON "ratings" USING btree ("subject_id");
  CREATE INDEX "ratings_person_idx" ON "ratings" USING btree ("person_id");
  CREATE INDEX "ratings_name_idx" ON "ratings" USING btree ("name_id");
  CREATE INDEX "ratings_hidden_idx" ON "ratings" USING btree ("hidden");
  CREATE INDEX "ratings_updated_at_idx" ON "ratings" USING btree ("updated_at");
  CREATE INDEX "ratings_created_at_idx" ON "ratings" USING btree ("created_at");
  CREATE UNIQUE INDEX "subject_person_idx" ON "ratings" USING btree ("subject_id","person_id");
  CREATE INDEX "rating_reports_rating_idx" ON "rating_reports" USING btree ("rating_id");
  CREATE INDEX "rating_reports_person_idx" ON "rating_reports" USING btree ("person_id");
  CREATE INDEX "rating_reports_handled_at_idx" ON "rating_reports" USING btree ("handled_at");
  CREATE INDEX "rating_reports_updated_at_idx" ON "rating_reports" USING btree ("updated_at");
  CREATE INDEX "rating_reports_created_at_idx" ON "rating_reports" USING btree ("created_at");
  CREATE UNIQUE INDEX "rating_person_idx" ON "rating_reports" USING btree ("rating_id","person_id");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_ratings_fk" FOREIGN KEY ("ratings_id") REFERENCES "public"."ratings"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_rating_reports_fk" FOREIGN KEY ("rating_reports_id") REFERENCES "public"."rating_reports"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_ratings_id_idx" ON "payload_locked_documents_rels" USING btree ("ratings_id");
  CREATE INDEX "payload_locked_documents_rels_rating_reports_id_idx" ON "payload_locked_documents_rels" USING btree ("rating_reports_id");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "ratings" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "rating_reports" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "ratings" CASCADE;
  DROP TABLE "rating_reports" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_ratings_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_rating_reports_fk";
  
  DROP INDEX "payload_locked_documents_rels_ratings_id_idx";
  DROP INDEX "payload_locked_documents_rels_rating_reports_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "ratings_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "rating_reports_id";
  DROP TYPE "public"."enum_rating_reports_reason";`)
}
