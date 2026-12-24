import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_orders_kind" AS ENUM('sale', 'reservation');
  ALTER TYPE "public"."enum_emails_template" ADD VALUE 'reservation-ready';
  ALTER TYPE "public"."enum_orders_lines_status" ADD VALUE 'reserved' BEFORE 'allocated';
  DROP INDEX "orders_stripe_session_id_idx";
  ALTER TABLE "products" ADD COLUMN "restock_by" timestamp(3) with time zone;
  ALTER TABLE "orders_lines" ADD COLUMN "reserved_until" timestamp(3) with time zone;
  ALTER TABLE "orders" ADD COLUMN "kind" "enum_orders_kind" DEFAULT 'sale' NOT NULL;
  ALTER TABLE "orders" ADD COLUMN "linked_order_id" integer;
  ALTER TABLE "orders" ADD CONSTRAINT "orders_linked_order_id_orders_id_fk" FOREIGN KEY ("linked_order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "orders_linked_order_idx" ON "orders" USING btree ("linked_order_id");
  CREATE UNIQUE INDEX "stripeSessionId_kind_idx" ON "orders" USING btree ("stripe_session_id","kind");
  CREATE INDEX "orders_stripe_session_id_idx" ON "orders" USING btree ("stripe_session_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" DROP CONSTRAINT "orders_linked_order_id_orders_id_fk";
  
  ALTER TABLE "emails" ALTER COLUMN "template" SET DATA TYPE text;
  DROP TYPE "public"."enum_emails_template";
  CREATE TYPE "public"."enum_emails_template" AS ENUM('test', 'admin-password-reset', 'contact-message', 'contact-received', 'order-confirmation', 'order-new-admin', 'order-shipped', 'order-delivered', 'account-verify', 'account-reset', 'account-exists', 'restock', 'stock-digest', 'refund', 'order-edited', 'order-payment-expired');
  ALTER TABLE "emails" ALTER COLUMN "template" SET DATA TYPE "public"."enum_emails_template" USING "template"::"public"."enum_emails_template";
  ALTER TABLE "orders_lines" ALTER COLUMN "status" SET DATA TYPE text;
  DROP TYPE "public"."enum_orders_lines_status";
  CREATE TYPE "public"."enum_orders_lines_status" AS ENUM('allocated', 'shipped', 'refunded');
  ALTER TABLE "orders_lines" ALTER COLUMN "status" SET DATA TYPE "public"."enum_orders_lines_status" USING "status"::"public"."enum_orders_lines_status";
  DROP INDEX "orders_linked_order_idx";
  DROP INDEX "stripeSessionId_kind_idx";
  DROP INDEX "orders_stripe_session_id_idx";
  CREATE UNIQUE INDEX "orders_stripe_session_id_idx" ON "orders" USING btree ("stripe_session_id");
  ALTER TABLE "products" DROP COLUMN "restock_by";
  ALTER TABLE "orders_lines" DROP COLUMN "reserved_until";
  ALTER TABLE "orders" DROP COLUMN "kind";
  ALTER TABLE "orders" DROP COLUMN "linked_order_id";
  DROP TYPE "public"."enum_orders_kind";`)
}
