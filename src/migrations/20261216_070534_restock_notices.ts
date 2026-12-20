import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * F-063 D-1: «Avísame cuando vuelva». Outside Payload's schema, like `wishlist`: gone with the
 * account or the variant. One open notice per account and variant; a sent one keeps its row.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE "restock_notices" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"user_id" text NOT NULL,
  	"variant_id" integer NOT NULL,
  	"created_at" timestamptz DEFAULT now() NOT NULL,
  	"notified_at" timestamptz
  );
  ALTER TABLE "restock_notices" ADD CONSTRAINT "restock_notices_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "restock_notices" ADD CONSTRAINT "restock_notices_variant_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."variants"("id") ON DELETE cascade ON UPDATE no action;
  CREATE UNIQUE INDEX "restock_notices_open_idx" ON "restock_notices" USING btree ("user_id", "variant_id") WHERE "notified_at" IS NULL;
  CREATE INDEX "restock_notices_variant_open_idx" ON "restock_notices" USING btree ("variant_id") WHERE "notified_at" IS NULL;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`DROP TABLE "restock_notices";`)
}
