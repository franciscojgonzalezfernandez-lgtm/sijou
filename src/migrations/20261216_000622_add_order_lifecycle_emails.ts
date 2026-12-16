import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_emails_template" ADD VALUE 'order-shipped';
  ALTER TYPE "public"."enum_emails_template" ADD VALUE 'order-delivered';
  ALTER TABLE "media" ADD COLUMN "sizes_email_url" varchar;
  ALTER TABLE "media" ADD COLUMN "sizes_email_width" numeric;
  ALTER TABLE "media" ADD COLUMN "sizes_email_height" numeric;
  ALTER TABLE "media" ADD COLUMN "sizes_email_mime_type" varchar;
  ALTER TABLE "media" ADD COLUMN "sizes_email_filesize" numeric;
  ALTER TABLE "media" ADD COLUMN "sizes_email_filename" varchar;
  ALTER TABLE "emails" ADD COLUMN "order_id" integer;
  ALTER TABLE "orders_lines" ADD COLUMN "image_id" integer;
  ALTER TABLE "orders" ADD COLUMN "access_token" varchar;
  ALTER TABLE "emails" ADD CONSTRAINT "emails_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "orders_lines" ADD CONSTRAINT "orders_lines_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "media_sizes_email_sizes_email_filename_idx" ON "media" USING btree ("sizes_email_filename");
  CREATE INDEX "emails_order_idx" ON "emails" USING btree ("order_id");
  CREATE INDEX "orders_lines_image_idx" ON "orders_lines" USING btree ("image_id");
  CREATE UNIQUE INDEX "orders_access_token_idx" ON "orders" USING btree ("access_token");`)

  // Orders that already exist get their «Mis pedidos» secret (two random UUIDs: 244 random bits)
  // before the column becomes mandatory.
  await db.execute(sql`
    UPDATE "orders"
    SET "access_token" = replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
    WHERE "access_token" IS NULL;
    ALTER TABLE "orders" ALTER COLUMN "access_token" SET NOT NULL;`)

  // D-10: lines bought before F-041 take the first photo their product has today.
  await db.execute(sql`
    UPDATE "orders_lines" AS line
    SET "image_id" = (
      SELECT gallery."image_id"
      FROM "variants" AS variant
      JOIN "products_gallery" AS gallery ON gallery."_parent_id" = variant."product_id"
      WHERE variant."id" = line."variant_id"
      ORDER BY gallery."_order"
      LIMIT 1)
    WHERE line."kind" = 'product' AND line."image_id" IS NULL;`)

  // D-6: emails queued before F-041 are linked to their order through their key
  // (`order-confirmation:{id}`, `order-new-admin:{id}:{address}`).
  await db.execute(sql`
    UPDATE "emails" AS email
    SET "order_id" = split_part(email."idempotency_key", ':', 2)::integer
    WHERE email."order_id" IS NULL
      AND email."idempotency_key" ~ '^order-(confirmation|new-admin):[0-9]{1,9}(:|$)'
      AND EXISTS (
        SELECT 1 FROM "orders"
        WHERE "orders"."id" = split_part(email."idempotency_key", ':', 2)::integer);`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  // The two email templates stay in the enum: emails already sent may use them.
  await db.execute(sql`
   ALTER TABLE "emails" DROP CONSTRAINT "emails_order_id_orders_id_fk";
  
  ALTER TABLE "orders_lines" DROP CONSTRAINT "orders_lines_image_id_media_id_fk";
  
  DROP INDEX "media_sizes_email_sizes_email_filename_idx";
  DROP INDEX "emails_order_idx";
  DROP INDEX "orders_lines_image_idx";
  DROP INDEX "orders_access_token_idx";
  ALTER TABLE "media" DROP COLUMN "sizes_email_url";
  ALTER TABLE "media" DROP COLUMN "sizes_email_width";
  ALTER TABLE "media" DROP COLUMN "sizes_email_height";
  ALTER TABLE "media" DROP COLUMN "sizes_email_mime_type";
  ALTER TABLE "media" DROP COLUMN "sizes_email_filesize";
  ALTER TABLE "media" DROP COLUMN "sizes_email_filename";
  ALTER TABLE "emails" DROP COLUMN "order_id";
  ALTER TABLE "orders_lines" DROP COLUMN "image_id";
  ALTER TABLE "orders" DROP COLUMN "access_token";`)
}
