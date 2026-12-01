import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_products_kind" AS ENUM('standard', 'pack');
  CREATE TABLE "products_components" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"variant_id" integer,
  	"quantity" numeric DEFAULT 1
  );
  
  ALTER TABLE "products_options_values_locales" ALTER COLUMN "label" DROP NOT NULL;
  ALTER TABLE "products_options" ALTER COLUMN "attribute" DROP NOT NULL;
  ALTER TABLE "products" ALTER COLUMN "restock_type" DROP NOT NULL;
  ALTER TABLE "products" ADD COLUMN "kind" "enum_products_kind" DEFAULT 'standard';
  ALTER TABLE "products_components" ADD CONSTRAINT "products_components_variant_id_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."variants"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "products_components" ADD CONSTRAINT "products_components_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "products_components_order_idx" ON "products_components" USING btree ("_order");
  CREATE INDEX "products_components_parent_id_idx" ON "products_components" USING btree ("_parent_id");
  CREATE INDEX "products_components_variant_idx" ON "products_components" USING btree ("variant_id");
  CREATE INDEX "products_kind_idx" ON "products" USING btree ("kind");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "products_components" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "products_components" CASCADE;
  DROP INDEX "products_kind_idx";
  ALTER TABLE "products_options_values_locales" ALTER COLUMN "label" SET NOT NULL;
  ALTER TABLE "products_options" ALTER COLUMN "attribute" SET NOT NULL;
  ALTER TABLE "products" ALTER COLUMN "restock_type" SET NOT NULL;
  ALTER TABLE "products" DROP COLUMN "kind";
  DROP TYPE "public"."enum_products_kind";`)
}
