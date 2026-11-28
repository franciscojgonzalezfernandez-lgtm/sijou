import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "product_collections" ADD COLUMN "show_in_menu" boolean DEFAULT false;
  ALTER TABLE "settings" ADD COLUMN "featured_collection_id" integer;
  ALTER TABLE "settings" ADD CONSTRAINT "settings_featured_collection_id_product_collections_id_fk" FOREIGN KEY ("featured_collection_id") REFERENCES "public"."product_collections"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "settings_featured_collection_idx" ON "settings" USING btree ("featured_collection_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "settings" DROP CONSTRAINT "settings_featured_collection_id_product_collections_id_fk";
  
  DROP INDEX "settings_featured_collection_idx";
  ALTER TABLE "product_collections" DROP COLUMN "show_in_menu";
  ALTER TABLE "settings" DROP COLUMN "featured_collection_id";`)
}
