import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "products" ADD COLUMN "published_at" timestamp(3) with time zone;
  CREATE INDEX "products_published_at_idx" ON "products" USING btree ("published_at");
  -- F-021 D-1: products already in the shop count as published when they were created.
  UPDATE "products" SET "published_at" = "created_at" WHERE "status" = 'published';`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP INDEX "products_published_at_idx";
  ALTER TABLE "products" DROP COLUMN "published_at";`)
}
