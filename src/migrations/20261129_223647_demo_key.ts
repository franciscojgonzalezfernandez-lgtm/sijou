import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "products" ADD COLUMN "demo_key" varchar;
  ALTER TABLE "variants" ADD COLUMN "demo_key" varchar;
  ALTER TABLE "categories" ADD COLUMN "demo_key" varchar;
  ALTER TABLE "product_collections" ADD COLUMN "demo_key" varchar;
  ALTER TABLE "media" ADD COLUMN "demo_key" varchar;
  CREATE UNIQUE INDEX "products_demo_key_idx" ON "products" USING btree ("demo_key");
  CREATE UNIQUE INDEX "variants_demo_key_idx" ON "variants" USING btree ("demo_key");
  CREATE UNIQUE INDEX "categories_demo_key_idx" ON "categories" USING btree ("demo_key");
  CREATE UNIQUE INDEX "product_collections_demo_key_idx" ON "product_collections" USING btree ("demo_key");
  CREATE UNIQUE INDEX "media_demo_key_idx" ON "media" USING btree ("demo_key");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP INDEX "products_demo_key_idx";
  DROP INDEX "variants_demo_key_idx";
  DROP INDEX "categories_demo_key_idx";
  DROP INDEX "product_collections_demo_key_idx";
  DROP INDEX "media_demo_key_idx";
  ALTER TABLE "products" DROP COLUMN "demo_key";
  ALTER TABLE "variants" DROP COLUMN "demo_key";
  ALTER TABLE "categories" DROP COLUMN "demo_key";
  ALTER TABLE "product_collections" DROP COLUMN "demo_key";
  ALTER TABLE "media" DROP COLUMN "demo_key";`)
}
