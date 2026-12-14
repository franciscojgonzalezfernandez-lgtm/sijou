import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_orders_lines_kind" AS ENUM('product', 'packaging');
  CREATE TYPE "public"."enum_orders_lines_status" AS ENUM('allocated', 'refunded');
  CREATE TYPE "public"."enum_orders_status" AS ENUM('paid', 'cancelled');
  CREATE TYPE "public"."enum_orders_locale" AS ENUM('en', 'de', 'es');
  CREATE TYPE "public"."enum_orders_refund_status" AS ENUM('none', 'pending', 'done');
  ALTER TYPE "public"."enum_emails_template" ADD VALUE 'order-confirmation';
  ALTER TYPE "public"."enum_emails_template" ADD VALUE 'order-new-admin';
  CREATE TABLE "orders_lines" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"name" varchar NOT NULL,
  	"sku" varchar,
  	"kind" "enum_orders_lines_kind" NOT NULL,
  	"quantity" numeric NOT NULL,
  	"unit_price" numeric DEFAULT 0 NOT NULL,
  	"original_price" numeric DEFAULT 0 NOT NULL,
  	"status" "enum_orders_lines_status" NOT NULL,
  	"refunded_amount" numeric DEFAULT 0 NOT NULL,
  	"variant_id" numeric NOT NULL,
  	"promotion_id" numeric,
  	"promotion_name" varchar
  );
  
  CREATE TABLE "orders" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"number" varchar NOT NULL,
  	"status" "enum_orders_status" NOT NULL,
  	"email" varchar NOT NULL,
  	"locale" "enum_orders_locale" NOT NULL,
  	"subtotal" numeric DEFAULT 0 NOT NULL,
  	"discount" numeric DEFAULT 0 NOT NULL,
  	"packaging_amount" numeric DEFAULT 0 NOT NULL,
  	"shipping" numeric DEFAULT 0 NOT NULL,
  	"total" numeric DEFAULT 0 NOT NULL,
  	"refunded" numeric DEFAULT 0 NOT NULL,
  	"refund_status" "enum_orders_refund_status" DEFAULT 'none' NOT NULL,
  	"currency" varchar DEFAULT 'CHF' NOT NULL,
  	"shipping_name" varchar NOT NULL,
  	"address_line1" varchar NOT NULL,
  	"address_line2" varchar,
  	"postal_code" varchar NOT NULL,
  	"city" varchar NOT NULL,
  	"state" varchar,
  	"country" varchar NOT NULL,
  	"phone" varchar,
  	"company" varchar,
  	"vat_id" varchar,
  	"shipping_zone" varchar,
  	"stripe_session_id" varchar NOT NULL,
  	"stripe_payment_intent_id" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "orders_lines" ADD CONSTRAINT "orders_lines_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "orders_lines_order_idx" ON "orders_lines" USING btree ("_order");
  CREATE INDEX "orders_lines_parent_id_idx" ON "orders_lines" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "orders_number_idx" ON "orders" USING btree ("number");
  CREATE INDEX "orders_status_idx" ON "orders" USING btree ("status");
  CREATE INDEX "orders_email_idx" ON "orders" USING btree ("email");
  CREATE INDEX "orders_refund_status_idx" ON "orders" USING btree ("refund_status");
  CREATE UNIQUE INDEX "orders_stripe_session_id_idx" ON "orders" USING btree ("stripe_session_id");
  CREATE INDEX "orders_stripe_payment_intent_id_idx" ON "orders" USING btree ("stripe_payment_intent_id");
  CREATE INDEX "orders_updated_at_idx" ON "orders" USING btree ("updated_at");
  CREATE INDEX "orders_created_at_idx" ON "orders" USING btree ("created_at");`)
  // F-033: tables without a panel, written with plain SQL by src/lib/orders.ts.
  // stripe_events: one row per handled event (the webhook is idempotent, ADR-06).
  // order_counters: the last order number of each year, taken inside the order's transaction.
  await db.execute(sql`
  CREATE TABLE "stripe_events" (
  	"id" text PRIMARY KEY NOT NULL,
  	"type" text NOT NULL,
  	"received_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  CREATE INDEX "stripe_events_received_at_idx" ON "stripe_events" USING btree ("received_at");
  CREATE TABLE "order_counters" (
  	"year" integer PRIMARY KEY NOT NULL,
  	"last" integer NOT NULL
  );`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "stripe_events";
  DROP TABLE "order_counters";
  DROP TABLE "orders_lines" CASCADE;
  DROP TABLE "orders" CASCADE;
  ALTER TABLE "emails" ALTER COLUMN "template" SET DATA TYPE text;
  DROP TYPE "public"."enum_emails_template";
  CREATE TYPE "public"."enum_emails_template" AS ENUM('test', 'admin-password-reset');
  ALTER TABLE "emails" ALTER COLUMN "template" SET DATA TYPE "public"."enum_emails_template" USING "template"::"public"."enum_emails_template";
  DROP TYPE "public"."enum_orders_lines_kind";
  DROP TYPE "public"."enum_orders_lines_status";
  DROP TYPE "public"."enum_orders_status";
  DROP TYPE "public"."enum_orders_locale";
  DROP TYPE "public"."enum_orders_refund_status";`)
}
