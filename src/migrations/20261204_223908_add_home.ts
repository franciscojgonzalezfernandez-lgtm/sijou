import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_home_blocks_hero_slides_link_type" AS ENUM('product', 'category', 'collection', 'page', 'url');
  CREATE TYPE "public"."enum_home_blocks_hero_slides_link_page" AS ENUM('products', 'featured', 'offers');
  CREATE TYPE "public"."enum_home_blocks_text_image_image_side" AS ENUM('left', 'right');
  CREATE TYPE "public"."enum_home_blocks_text_image_link_type" AS ENUM('product', 'category', 'collection', 'page', 'url');
  CREATE TYPE "public"."enum_home_blocks_text_image_link_page" AS ENUM('products', 'featured', 'offers');
  CREATE TYPE "public"."enum_home_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__home_v_blocks_hero_slides_link_type" AS ENUM('product', 'category', 'collection', 'page', 'url');
  CREATE TYPE "public"."enum__home_v_blocks_hero_slides_link_page" AS ENUM('products', 'featured', 'offers');
  CREATE TYPE "public"."enum__home_v_blocks_text_image_image_side" AS ENUM('left', 'right');
  CREATE TYPE "public"."enum__home_v_blocks_text_image_link_type" AS ENUM('product', 'category', 'collection', 'page', 'url');
  CREATE TYPE "public"."enum__home_v_blocks_text_image_link_page" AS ENUM('products', 'featured', 'offers');
  CREATE TYPE "public"."enum__home_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__home_v_published_locale" AS ENUM('es', 'en', 'de');
  CREATE TYPE "public"."enum_announcement_link_type" AS ENUM('product', 'category', 'collection', 'page', 'url');
  CREATE TYPE "public"."enum_announcement_link_page" AS ENUM('products', 'featured', 'offers');
  ALTER TYPE "public"."enum_audit_log_entity" ADD VALUE 'home';
  ALTER TYPE "public"."enum_audit_log_entity" ADD VALUE 'announcement';
  CREATE TABLE "home_blocks_hero_slides" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"image_id" integer,
  	"link_type" "enum_home_blocks_hero_slides_link_type",
  	"link_product_id" integer,
  	"link_category_id" integer,
  	"link_collection_id" integer,
  	"link_page" "enum_home_blocks_hero_slides_link_page",
  	"link_url" varchar
  );
  
  CREATE TABLE "home_blocks_hero_slides_locales" (
  	"title" varchar,
  	"text" varchar,
  	"button_label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "home_blocks_hero" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"block_name" varchar
  );
  
  CREATE TABLE "home_blocks_featured_products" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"block_name" varchar
  );
  
  CREATE TABLE "home_blocks_featured_products_locales" (
  	"title" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "home_blocks_featured_collection" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"collection_id" integer,
  	"limit" numeric DEFAULT 8,
  	"block_name" varchar
  );
  
  CREATE TABLE "home_blocks_text_image" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"image_id" integer,
  	"image_side" "enum_home_blocks_text_image_image_side" DEFAULT 'left',
  	"link_type" "enum_home_blocks_text_image_link_type",
  	"link_product_id" integer,
  	"link_category_id" integer,
  	"link_collection_id" integer,
  	"link_page" "enum_home_blocks_text_image_link_page",
  	"link_url" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "home_blocks_text_image_locales" (
  	"title" varchar,
  	"text" varchar,
  	"link_label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "home" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"demo_key" varchar,
  	"_status" "enum_home_status" DEFAULT 'draft',
  	"updated_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone
  );
  
  CREATE TABLE "home_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"products_id" integer
  );
  
  CREATE TABLE "_home_v_blocks_hero_slides" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"image_id" integer,
  	"link_type" "enum__home_v_blocks_hero_slides_link_type",
  	"link_product_id" integer,
  	"link_category_id" integer,
  	"link_collection_id" integer,
  	"link_page" "enum__home_v_blocks_hero_slides_link_page",
  	"link_url" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_home_v_blocks_hero_slides_locales" (
  	"title" varchar,
  	"text" varchar,
  	"button_label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_home_v_blocks_hero" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "_home_v_blocks_featured_products" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "_home_v_blocks_featured_products_locales" (
  	"title" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_home_v_blocks_featured_collection" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"collection_id" integer,
  	"limit" numeric DEFAULT 8,
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "_home_v_blocks_text_image" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"image_id" integer,
  	"image_side" "enum__home_v_blocks_text_image_image_side" DEFAULT 'left',
  	"link_type" "enum__home_v_blocks_text_image_link_type",
  	"link_product_id" integer,
  	"link_category_id" integer,
  	"link_collection_id" integer,
  	"link_page" "enum__home_v_blocks_text_image_link_page",
  	"link_url" varchar,
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "_home_v_blocks_text_image_locales" (
  	"title" varchar,
  	"text" varchar,
  	"link_label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_home_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"version_demo_key" varchar,
  	"version__status" "enum__home_v_version_status" DEFAULT 'draft',
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"snapshot" boolean,
  	"published_locale" "enum__home_v_published_locale",
  	"latest" boolean
  );
  
  CREATE TABLE "_home_v_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"products_id" integer
  );
  
  CREATE TABLE "announcement" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"active" boolean DEFAULT false,
  	"link_type" "enum_announcement_link_type",
  	"link_product_id" integer,
  	"link_category_id" integer,
  	"link_collection_id" integer,
  	"link_page" "enum_announcement_link_page",
  	"link_url" varchar,
  	"starts_at" timestamp(3) with time zone,
  	"ends_at" timestamp(3) with time zone,
  	"updated_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone
  );
  
  CREATE TABLE "announcement_locales" (
  	"text" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  ALTER TABLE "home_blocks_hero_slides" ADD CONSTRAINT "home_blocks_hero_slides_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "home_blocks_hero_slides" ADD CONSTRAINT "home_blocks_hero_slides_link_product_id_products_id_fk" FOREIGN KEY ("link_product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "home_blocks_hero_slides" ADD CONSTRAINT "home_blocks_hero_slides_link_category_id_categories_id_fk" FOREIGN KEY ("link_category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "home_blocks_hero_slides" ADD CONSTRAINT "home_blocks_hero_slides_link_collection_id_product_collections_id_fk" FOREIGN KEY ("link_collection_id") REFERENCES "public"."product_collections"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "home_blocks_hero_slides" ADD CONSTRAINT "home_blocks_hero_slides_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."home_blocks_hero"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "home_blocks_hero_slides_locales" ADD CONSTRAINT "home_blocks_hero_slides_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."home_blocks_hero_slides"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "home_blocks_hero" ADD CONSTRAINT "home_blocks_hero_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."home"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "home_blocks_featured_products" ADD CONSTRAINT "home_blocks_featured_products_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."home"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "home_blocks_featured_products_locales" ADD CONSTRAINT "home_blocks_featured_products_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."home_blocks_featured_products"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "home_blocks_featured_collection" ADD CONSTRAINT "home_blocks_featured_collection_collection_id_product_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."product_collections"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "home_blocks_featured_collection" ADD CONSTRAINT "home_blocks_featured_collection_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."home"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "home_blocks_text_image" ADD CONSTRAINT "home_blocks_text_image_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "home_blocks_text_image" ADD CONSTRAINT "home_blocks_text_image_link_product_id_products_id_fk" FOREIGN KEY ("link_product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "home_blocks_text_image" ADD CONSTRAINT "home_blocks_text_image_link_category_id_categories_id_fk" FOREIGN KEY ("link_category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "home_blocks_text_image" ADD CONSTRAINT "home_blocks_text_image_link_collection_id_product_collections_id_fk" FOREIGN KEY ("link_collection_id") REFERENCES "public"."product_collections"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "home_blocks_text_image" ADD CONSTRAINT "home_blocks_text_image_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."home"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "home_blocks_text_image_locales" ADD CONSTRAINT "home_blocks_text_image_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."home_blocks_text_image"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "home_rels" ADD CONSTRAINT "home_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."home"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "home_rels" ADD CONSTRAINT "home_rels_products_fk" FOREIGN KEY ("products_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_home_v_blocks_hero_slides" ADD CONSTRAINT "_home_v_blocks_hero_slides_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_home_v_blocks_hero_slides" ADD CONSTRAINT "_home_v_blocks_hero_slides_link_product_id_products_id_fk" FOREIGN KEY ("link_product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_home_v_blocks_hero_slides" ADD CONSTRAINT "_home_v_blocks_hero_slides_link_category_id_categories_id_fk" FOREIGN KEY ("link_category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_home_v_blocks_hero_slides" ADD CONSTRAINT "_home_v_blocks_hero_slides_link_collection_id_product_collections_id_fk" FOREIGN KEY ("link_collection_id") REFERENCES "public"."product_collections"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_home_v_blocks_hero_slides" ADD CONSTRAINT "_home_v_blocks_hero_slides_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_home_v_blocks_hero"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_home_v_blocks_hero_slides_locales" ADD CONSTRAINT "_home_v_blocks_hero_slides_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_home_v_blocks_hero_slides"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_home_v_blocks_hero" ADD CONSTRAINT "_home_v_blocks_hero_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_home_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_home_v_blocks_featured_products" ADD CONSTRAINT "_home_v_blocks_featured_products_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_home_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_home_v_blocks_featured_products_locales" ADD CONSTRAINT "_home_v_blocks_featured_products_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_home_v_blocks_featured_products"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_home_v_blocks_featured_collection" ADD CONSTRAINT "_home_v_blocks_featured_collection_collection_id_product_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."product_collections"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_home_v_blocks_featured_collection" ADD CONSTRAINT "_home_v_blocks_featured_collection_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_home_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_home_v_blocks_text_image" ADD CONSTRAINT "_home_v_blocks_text_image_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_home_v_blocks_text_image" ADD CONSTRAINT "_home_v_blocks_text_image_link_product_id_products_id_fk" FOREIGN KEY ("link_product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_home_v_blocks_text_image" ADD CONSTRAINT "_home_v_blocks_text_image_link_category_id_categories_id_fk" FOREIGN KEY ("link_category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_home_v_blocks_text_image" ADD CONSTRAINT "_home_v_blocks_text_image_link_collection_id_product_collections_id_fk" FOREIGN KEY ("link_collection_id") REFERENCES "public"."product_collections"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_home_v_blocks_text_image" ADD CONSTRAINT "_home_v_blocks_text_image_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_home_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_home_v_blocks_text_image_locales" ADD CONSTRAINT "_home_v_blocks_text_image_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_home_v_blocks_text_image"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_home_v_rels" ADD CONSTRAINT "_home_v_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_home_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_home_v_rels" ADD CONSTRAINT "_home_v_rels_products_fk" FOREIGN KEY ("products_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "announcement" ADD CONSTRAINT "announcement_link_product_id_products_id_fk" FOREIGN KEY ("link_product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "announcement" ADD CONSTRAINT "announcement_link_category_id_categories_id_fk" FOREIGN KEY ("link_category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "announcement" ADD CONSTRAINT "announcement_link_collection_id_product_collections_id_fk" FOREIGN KEY ("link_collection_id") REFERENCES "public"."product_collections"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "announcement_locales" ADD CONSTRAINT "announcement_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."announcement"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "home_blocks_hero_slides_order_idx" ON "home_blocks_hero_slides" USING btree ("_order");
  CREATE INDEX "home_blocks_hero_slides_parent_id_idx" ON "home_blocks_hero_slides" USING btree ("_parent_id");
  CREATE INDEX "home_blocks_hero_slides_image_idx" ON "home_blocks_hero_slides" USING btree ("image_id");
  CREATE INDEX "home_blocks_hero_slides_link_link_product_idx" ON "home_blocks_hero_slides" USING btree ("link_product_id");
  CREATE INDEX "home_blocks_hero_slides_link_link_category_idx" ON "home_blocks_hero_slides" USING btree ("link_category_id");
  CREATE INDEX "home_blocks_hero_slides_link_link_collection_idx" ON "home_blocks_hero_slides" USING btree ("link_collection_id");
  CREATE UNIQUE INDEX "home_blocks_hero_slides_locales_locale_parent_id_unique" ON "home_blocks_hero_slides_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "home_blocks_hero_slides_locales_parent_id_idx" ON "home_blocks_hero_slides_locales" USING btree ("_parent_id");
  CREATE INDEX "home_blocks_hero_order_idx" ON "home_blocks_hero" USING btree ("_order");
  CREATE INDEX "home_blocks_hero_parent_id_idx" ON "home_blocks_hero" USING btree ("_parent_id");
  CREATE INDEX "home_blocks_hero_path_idx" ON "home_blocks_hero" USING btree ("_path");
  CREATE INDEX "home_blocks_featured_products_order_idx" ON "home_blocks_featured_products" USING btree ("_order");
  CREATE INDEX "home_blocks_featured_products_parent_id_idx" ON "home_blocks_featured_products" USING btree ("_parent_id");
  CREATE INDEX "home_blocks_featured_products_path_idx" ON "home_blocks_featured_products" USING btree ("_path");
  CREATE UNIQUE INDEX "home_blocks_featured_products_locales_locale_parent_id_uniqu" ON "home_blocks_featured_products_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "home_blocks_featured_products_locales_parent_id_idx" ON "home_blocks_featured_products_locales" USING btree ("_parent_id");
  CREATE INDEX "home_blocks_featured_collection_order_idx" ON "home_blocks_featured_collection" USING btree ("_order");
  CREATE INDEX "home_blocks_featured_collection_parent_id_idx" ON "home_blocks_featured_collection" USING btree ("_parent_id");
  CREATE INDEX "home_blocks_featured_collection_path_idx" ON "home_blocks_featured_collection" USING btree ("_path");
  CREATE INDEX "home_blocks_featured_collection_collection_idx" ON "home_blocks_featured_collection" USING btree ("collection_id");
  CREATE INDEX "home_blocks_text_image_order_idx" ON "home_blocks_text_image" USING btree ("_order");
  CREATE INDEX "home_blocks_text_image_parent_id_idx" ON "home_blocks_text_image" USING btree ("_parent_id");
  CREATE INDEX "home_blocks_text_image_path_idx" ON "home_blocks_text_image" USING btree ("_path");
  CREATE INDEX "home_blocks_text_image_image_idx" ON "home_blocks_text_image" USING btree ("image_id");
  CREATE INDEX "home_blocks_text_image_link_link_product_idx" ON "home_blocks_text_image" USING btree ("link_product_id");
  CREATE INDEX "home_blocks_text_image_link_link_category_idx" ON "home_blocks_text_image" USING btree ("link_category_id");
  CREATE INDEX "home_blocks_text_image_link_link_collection_idx" ON "home_blocks_text_image" USING btree ("link_collection_id");
  CREATE UNIQUE INDEX "home_blocks_text_image_locales_locale_parent_id_unique" ON "home_blocks_text_image_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "home_blocks_text_image_locales_parent_id_idx" ON "home_blocks_text_image_locales" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "home_demo_key_idx" ON "home" USING btree ("demo_key");
  CREATE INDEX "home__status_idx" ON "home" USING btree ("_status");
  CREATE INDEX "home_rels_order_idx" ON "home_rels" USING btree ("order");
  CREATE INDEX "home_rels_parent_idx" ON "home_rels" USING btree ("parent_id");
  CREATE INDEX "home_rels_path_idx" ON "home_rels" USING btree ("path");
  CREATE INDEX "home_rels_products_id_idx" ON "home_rels" USING btree ("products_id");
  CREATE INDEX "_home_v_blocks_hero_slides_order_idx" ON "_home_v_blocks_hero_slides" USING btree ("_order");
  CREATE INDEX "_home_v_blocks_hero_slides_parent_id_idx" ON "_home_v_blocks_hero_slides" USING btree ("_parent_id");
  CREATE INDEX "_home_v_blocks_hero_slides_image_idx" ON "_home_v_blocks_hero_slides" USING btree ("image_id");
  CREATE INDEX "_home_v_blocks_hero_slides_link_link_product_idx" ON "_home_v_blocks_hero_slides" USING btree ("link_product_id");
  CREATE INDEX "_home_v_blocks_hero_slides_link_link_category_idx" ON "_home_v_blocks_hero_slides" USING btree ("link_category_id");
  CREATE INDEX "_home_v_blocks_hero_slides_link_link_collection_idx" ON "_home_v_blocks_hero_slides" USING btree ("link_collection_id");
  CREATE UNIQUE INDEX "_home_v_blocks_hero_slides_locales_locale_parent_id_unique" ON "_home_v_blocks_hero_slides_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "_home_v_blocks_hero_slides_locales_parent_id_idx" ON "_home_v_blocks_hero_slides_locales" USING btree ("_parent_id");
  CREATE INDEX "_home_v_blocks_hero_order_idx" ON "_home_v_blocks_hero" USING btree ("_order");
  CREATE INDEX "_home_v_blocks_hero_parent_id_idx" ON "_home_v_blocks_hero" USING btree ("_parent_id");
  CREATE INDEX "_home_v_blocks_hero_path_idx" ON "_home_v_blocks_hero" USING btree ("_path");
  CREATE INDEX "_home_v_blocks_featured_products_order_idx" ON "_home_v_blocks_featured_products" USING btree ("_order");
  CREATE INDEX "_home_v_blocks_featured_products_parent_id_idx" ON "_home_v_blocks_featured_products" USING btree ("_parent_id");
  CREATE INDEX "_home_v_blocks_featured_products_path_idx" ON "_home_v_blocks_featured_products" USING btree ("_path");
  CREATE UNIQUE INDEX "_home_v_blocks_featured_products_locales_locale_parent_id_un" ON "_home_v_blocks_featured_products_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "_home_v_blocks_featured_products_locales_parent_id_idx" ON "_home_v_blocks_featured_products_locales" USING btree ("_parent_id");
  CREATE INDEX "_home_v_blocks_featured_collection_order_idx" ON "_home_v_blocks_featured_collection" USING btree ("_order");
  CREATE INDEX "_home_v_blocks_featured_collection_parent_id_idx" ON "_home_v_blocks_featured_collection" USING btree ("_parent_id");
  CREATE INDEX "_home_v_blocks_featured_collection_path_idx" ON "_home_v_blocks_featured_collection" USING btree ("_path");
  CREATE INDEX "_home_v_blocks_featured_collection_collection_idx" ON "_home_v_blocks_featured_collection" USING btree ("collection_id");
  CREATE INDEX "_home_v_blocks_text_image_order_idx" ON "_home_v_blocks_text_image" USING btree ("_order");
  CREATE INDEX "_home_v_blocks_text_image_parent_id_idx" ON "_home_v_blocks_text_image" USING btree ("_parent_id");
  CREATE INDEX "_home_v_blocks_text_image_path_idx" ON "_home_v_blocks_text_image" USING btree ("_path");
  CREATE INDEX "_home_v_blocks_text_image_image_idx" ON "_home_v_blocks_text_image" USING btree ("image_id");
  CREATE INDEX "_home_v_blocks_text_image_link_link_product_idx" ON "_home_v_blocks_text_image" USING btree ("link_product_id");
  CREATE INDEX "_home_v_blocks_text_image_link_link_category_idx" ON "_home_v_blocks_text_image" USING btree ("link_category_id");
  CREATE INDEX "_home_v_blocks_text_image_link_link_collection_idx" ON "_home_v_blocks_text_image" USING btree ("link_collection_id");
  CREATE UNIQUE INDEX "_home_v_blocks_text_image_locales_locale_parent_id_unique" ON "_home_v_blocks_text_image_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "_home_v_blocks_text_image_locales_parent_id_idx" ON "_home_v_blocks_text_image_locales" USING btree ("_parent_id");
  CREATE INDEX "_home_v_version_version_demo_key_idx" ON "_home_v" USING btree ("version_demo_key");
  CREATE INDEX "_home_v_version_version__status_idx" ON "_home_v" USING btree ("version__status");
  CREATE INDEX "_home_v_created_at_idx" ON "_home_v" USING btree ("created_at");
  CREATE INDEX "_home_v_updated_at_idx" ON "_home_v" USING btree ("updated_at");
  CREATE INDEX "_home_v_snapshot_idx" ON "_home_v" USING btree ("snapshot");
  CREATE INDEX "_home_v_published_locale_idx" ON "_home_v" USING btree ("published_locale");
  CREATE INDEX "_home_v_latest_idx" ON "_home_v" USING btree ("latest");
  CREATE INDEX "_home_v_rels_order_idx" ON "_home_v_rels" USING btree ("order");
  CREATE INDEX "_home_v_rels_parent_idx" ON "_home_v_rels" USING btree ("parent_id");
  CREATE INDEX "_home_v_rels_path_idx" ON "_home_v_rels" USING btree ("path");
  CREATE INDEX "_home_v_rels_products_id_idx" ON "_home_v_rels" USING btree ("products_id");
  CREATE INDEX "announcement_link_link_product_idx" ON "announcement" USING btree ("link_product_id");
  CREATE INDEX "announcement_link_link_category_idx" ON "announcement" USING btree ("link_category_id");
  CREATE INDEX "announcement_link_link_collection_idx" ON "announcement" USING btree ("link_collection_id");
  CREATE UNIQUE INDEX "announcement_locales_locale_parent_id_unique" ON "announcement_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "announcement_locales_parent_id_idx" ON "announcement_locales" USING btree ("_parent_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "home_blocks_hero_slides" CASCADE;
  DROP TABLE "home_blocks_hero_slides_locales" CASCADE;
  DROP TABLE "home_blocks_hero" CASCADE;
  DROP TABLE "home_blocks_featured_products" CASCADE;
  DROP TABLE "home_blocks_featured_products_locales" CASCADE;
  DROP TABLE "home_blocks_featured_collection" CASCADE;
  DROP TABLE "home_blocks_text_image" CASCADE;
  DROP TABLE "home_blocks_text_image_locales" CASCADE;
  DROP TABLE "home" CASCADE;
  DROP TABLE "home_rels" CASCADE;
  DROP TABLE "_home_v_blocks_hero_slides" CASCADE;
  DROP TABLE "_home_v_blocks_hero_slides_locales" CASCADE;
  DROP TABLE "_home_v_blocks_hero" CASCADE;
  DROP TABLE "_home_v_blocks_featured_products" CASCADE;
  DROP TABLE "_home_v_blocks_featured_products_locales" CASCADE;
  DROP TABLE "_home_v_blocks_featured_collection" CASCADE;
  DROP TABLE "_home_v_blocks_text_image" CASCADE;
  DROP TABLE "_home_v_blocks_text_image_locales" CASCADE;
  DROP TABLE "_home_v" CASCADE;
  DROP TABLE "_home_v_rels" CASCADE;
  DROP TABLE "announcement" CASCADE;
  DROP TABLE "announcement_locales" CASCADE;
  ALTER TABLE "audit_log" ALTER COLUMN "entity" SET DATA TYPE text;
  DROP TYPE "public"."enum_audit_log_entity";
  CREATE TYPE "public"."enum_audit_log_entity" AS ENUM('products', 'variants', 'lots', 'promotions', 'settings');
  ALTER TABLE "audit_log" ALTER COLUMN "entity" SET DATA TYPE "public"."enum_audit_log_entity" USING "entity"::"public"."enum_audit_log_entity";
  DROP TYPE "public"."enum_home_blocks_hero_slides_link_type";
  DROP TYPE "public"."enum_home_blocks_hero_slides_link_page";
  DROP TYPE "public"."enum_home_blocks_text_image_image_side";
  DROP TYPE "public"."enum_home_blocks_text_image_link_type";
  DROP TYPE "public"."enum_home_blocks_text_image_link_page";
  DROP TYPE "public"."enum_home_status";
  DROP TYPE "public"."enum__home_v_blocks_hero_slides_link_type";
  DROP TYPE "public"."enum__home_v_blocks_hero_slides_link_page";
  DROP TYPE "public"."enum__home_v_blocks_text_image_image_side";
  DROP TYPE "public"."enum__home_v_blocks_text_image_link_type";
  DROP TYPE "public"."enum__home_v_blocks_text_image_link_page";
  DROP TYPE "public"."enum__home_v_version_status";
  DROP TYPE "public"."enum__home_v_published_locale";
  DROP TYPE "public"."enum_announcement_link_type";
  DROP TYPE "public"."enum_announcement_link_page";`)
}
