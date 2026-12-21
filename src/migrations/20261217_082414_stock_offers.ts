import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_stock_movements_reason" ADD VALUE 'offer';
  ALTER TYPE "public"."enum_emails_template" ADD VALUE 'stock-digest';
  ALTER TABLE "products" ADD COLUMN "offer_discount" numeric DEFAULT 30;
  ALTER TABLE "lots" ADD COLUMN "offer_since" timestamp(3) with time zone;`)
  // F-014 D-2: moving a lot to «Ofertas» leaves a movement without changing its quantity. The
  // reason is compared as text: a value added to an enum cannot be used in the same transaction.
  await db.execute(sql`
  ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_delta_check";
  ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_delta_check"
    CHECK (("delta" <> 0 OR "reason"::text = 'offer') AND "delta" = trunc("delta"));`)
  // F-014 D-7: variants already alerted for low stock, forgotten once they recover.
  await db.execute(sql`
  CREATE TABLE "low_stock_alerts" (
    "variant_id" integer PRIMARY KEY REFERENCES "variants"("id") ON DELETE CASCADE,
    "alerted_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );`)
}

/** Refuses (by the constraint) once an `offer` movement exists: movements are never deleted. */
export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DROP TABLE "low_stock_alerts";
  ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_delta_check";
  ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_delta_check"
    CHECK ("delta" <> 0 AND "delta" = trunc("delta"));
  DELETE FROM "emails" WHERE "template" = 'stock-digest';`)
  await db.execute(sql`
   ALTER TABLE "stock_movements" ALTER COLUMN "reason" SET DATA TYPE text;
  DROP TYPE "public"."enum_stock_movements_reason";
  CREATE TYPE "public"."enum_stock_movements_reason" AS ENUM('receipt', 'breakage', 'gift', 'correction', 'other', 'sale', 'expiry');
  ALTER TABLE "stock_movements" ALTER COLUMN "reason" SET DATA TYPE "public"."enum_stock_movements_reason" USING "reason"::"public"."enum_stock_movements_reason";
  ALTER TABLE "emails" ALTER COLUMN "template" SET DATA TYPE text;
  DROP TYPE "public"."enum_emails_template";
  CREATE TYPE "public"."enum_emails_template" AS ENUM('test', 'admin-password-reset', 'contact-message', 'contact-received', 'order-confirmation', 'order-new-admin', 'order-shipped', 'order-delivered', 'account-verify', 'account-reset', 'account-exists', 'restock');
  ALTER TABLE "emails" ALTER COLUMN "template" SET DATA TYPE "public"."enum_emails_template" USING "template"::"public"."enum_emails_template";
  ALTER TABLE "products" DROP COLUMN "offer_discount";
  ALTER TABLE "lots" DROP COLUMN "offer_since";`)
}
