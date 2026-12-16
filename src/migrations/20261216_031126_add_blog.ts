import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_posts_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum_post_topics_status" AS ENUM('draft', 'published');
  ALTER TYPE "public"."enum_audit_log_entity" ADD VALUE 'posts';
  ALTER TYPE "public"."enum_audit_log_entity" ADD VALUE 'post-topics';
  ALTER TYPE "public"."enum_slug_history_kind" ADD VALUE 'post';
  ALTER TYPE "public"."enum_slug_history_kind" ADD VALUE 'topic';
  CREATE TABLE "posts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"status" "enum_posts_status" DEFAULT 'draft' NOT NULL,
  	"published_at" timestamp(3) with time zone,
  	"author" varchar DEFAULT 'Sijôu',
  	"image_id" integer,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "posts_locales" (
  	"name" varchar NOT NULL,
  	"slug" varchar,
  	"excerpt" varchar,
  	"content" jsonb,
  	"seo_title" varchar,
  	"seo_description" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "posts_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"post_topics_id" integer,
  	"products_id" integer
  );
  
  CREATE TABLE "post_topics" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"status" "enum_post_topics_status" DEFAULT 'draft' NOT NULL,
  	"position" numeric DEFAULT 0 NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "post_topics_locales" (
  	"name" varchar NOT NULL,
  	"slug" varchar,
  	"description" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  ALTER TABLE "ingredients_rels" ADD COLUMN "posts_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "posts_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "post_topics_id" integer;
  ALTER TABLE "posts" ADD CONSTRAINT "posts_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "posts_locales" ADD CONSTRAINT "posts_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "posts_rels" ADD CONSTRAINT "posts_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "posts_rels" ADD CONSTRAINT "posts_rels_post_topics_fk" FOREIGN KEY ("post_topics_id") REFERENCES "public"."post_topics"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "posts_rels" ADD CONSTRAINT "posts_rels_products_fk" FOREIGN KEY ("products_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "post_topics_locales" ADD CONSTRAINT "post_topics_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."post_topics"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "posts_status_idx" ON "posts" USING btree ("status");
  CREATE INDEX "posts_published_at_idx" ON "posts" USING btree ("published_at");
  CREATE INDEX "posts_image_idx" ON "posts" USING btree ("image_id");
  CREATE INDEX "posts_updated_at_idx" ON "posts" USING btree ("updated_at");
  CREATE INDEX "posts_created_at_idx" ON "posts" USING btree ("created_at");
  CREATE INDEX "posts_slug_idx" ON "posts_locales" USING btree ("slug","_locale");
  CREATE UNIQUE INDEX "posts_locales_locale_parent_id_unique" ON "posts_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "posts_locales_parent_id_idx" ON "posts_locales" USING btree ("_parent_id");
  CREATE INDEX "posts_rels_order_idx" ON "posts_rels" USING btree ("order");
  CREATE INDEX "posts_rels_parent_idx" ON "posts_rels" USING btree ("parent_id");
  CREATE INDEX "posts_rels_path_idx" ON "posts_rels" USING btree ("path");
  CREATE INDEX "posts_rels_post_topics_id_idx" ON "posts_rels" USING btree ("post_topics_id");
  CREATE INDEX "posts_rels_products_id_idx" ON "posts_rels" USING btree ("products_id");
  CREATE INDEX "post_topics_status_idx" ON "post_topics" USING btree ("status");
  CREATE INDEX "post_topics_updated_at_idx" ON "post_topics" USING btree ("updated_at");
  CREATE INDEX "post_topics_created_at_idx" ON "post_topics" USING btree ("created_at");
  CREATE INDEX "post_topics_slug_idx" ON "post_topics_locales" USING btree ("slug","_locale");
  CREATE UNIQUE INDEX "post_topics_locales_locale_parent_id_unique" ON "post_topics_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "post_topics_locales_parent_id_idx" ON "post_topics_locales" USING btree ("_parent_id");
  ALTER TABLE "ingredients_rels" ADD CONSTRAINT "ingredients_rels_posts_fk" FOREIGN KEY ("posts_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_posts_fk" FOREIGN KEY ("posts_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_post_topics_fk" FOREIGN KEY ("post_topics_id") REFERENCES "public"."post_topics"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "ingredients_rels_posts_id_idx" ON "ingredients_rels" USING btree ("posts_id");
  CREATE INDEX "payload_locked_documents_rels_posts_id_idx" ON "payload_locked_documents_rels" USING btree ("posts_id");
  CREATE INDEX "payload_locked_documents_rels_post_topics_id_idx" ON "payload_locked_documents_rels" USING btree ("post_topics_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "posts" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "posts_locales" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "posts_rels" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "post_topics" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "post_topics_locales" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "posts" CASCADE;
  DROP TABLE "posts_locales" CASCADE;
  DROP TABLE "posts_rels" CASCADE;
  DROP TABLE "post_topics" CASCADE;
  DROP TABLE "post_topics_locales" CASCADE;
  ALTER TABLE "ingredients_rels" DROP CONSTRAINT "ingredients_rels_posts_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_posts_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_post_topics_fk";
  
  ALTER TABLE "audit_log" ALTER COLUMN "entity" SET DATA TYPE text;
  DROP TYPE "public"."enum_audit_log_entity";
  CREATE TYPE "public"."enum_audit_log_entity" AS ENUM('products', 'variants', 'lots', 'promotions', 'settings', 'home', 'announcement', 'shipping', 'pages', 'ingredients');
  ALTER TABLE "audit_log" ALTER COLUMN "entity" SET DATA TYPE "public"."enum_audit_log_entity" USING "entity"::"public"."enum_audit_log_entity";
  ALTER TABLE "slug_history" ALTER COLUMN "kind" SET DATA TYPE text;
  DROP TYPE "public"."enum_slug_history_kind";
  CREATE TYPE "public"."enum_slug_history_kind" AS ENUM('product', 'category', 'collection', 'page');
  ALTER TABLE "slug_history" ALTER COLUMN "kind" SET DATA TYPE "public"."enum_slug_history_kind" USING "kind"::"public"."enum_slug_history_kind";
  DROP INDEX "ingredients_rels_posts_id_idx";
  DROP INDEX "payload_locked_documents_rels_posts_id_idx";
  DROP INDEX "payload_locked_documents_rels_post_topics_id_idx";
  ALTER TABLE "ingredients_rels" DROP COLUMN "posts_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "posts_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "post_topics_id";
  DROP TYPE "public"."enum_posts_status";
  DROP TYPE "public"."enum_post_topics_status";`)
}
