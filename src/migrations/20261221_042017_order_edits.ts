import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_orders_edits_settlement" AS ENUM('none', 'credit', 'card');
  ALTER TYPE "public"."enum_audit_log_entity" ADD VALUE 'orders';
  ALTER TYPE "public"."enum_emails_template" ADD VALUE 'order-edited';
  CREATE TABLE "orders_edits" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"request_id" varchar NOT NULL,
  	"address" jsonb,
  	"removed" jsonb,
  	"added" jsonb,
  	"shipping_before" numeric NOT NULL,
  	"shipping_after" numeric NOT NULL,
  	"total_before" numeric NOT NULL,
  	"total_after" numeric NOT NULL,
  	"difference" numeric NOT NULL,
  	"settlement" "enum_orders_edits_settlement" NOT NULL,
  	"credit" numeric DEFAULT 0,
  	"card" numeric DEFAULT 0,
  	"stripe_refund_id" varchar,
  	"created_at" timestamp(3) with time zone NOT NULL,
  	"created_by" varchar
  );
  
  ALTER TABLE "orders_edits" ADD CONSTRAINT "orders_edits_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "orders_edits_order_idx" ON "orders_edits" USING btree ("_order");
  CREATE INDEX "orders_edits_parent_id_idx" ON "orders_edits" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "orders_edits_request_id_idx" ON "orders_edits" USING btree ("request_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "orders_edits" CASCADE;
  ALTER TABLE "audit_log" ALTER COLUMN "entity" SET DATA TYPE text;
  DROP TYPE "public"."enum_audit_log_entity";
  CREATE TYPE "public"."enum_audit_log_entity" AS ENUM('products', 'variants', 'lots', 'promotions', 'settings', 'home', 'announcement', 'shipping', 'pages', 'ingredients', 'posts', 'post-topics');
  ALTER TABLE "audit_log" ALTER COLUMN "entity" SET DATA TYPE "public"."enum_audit_log_entity" USING "entity"::"public"."enum_audit_log_entity";
  ALTER TABLE "emails" ALTER COLUMN "template" SET DATA TYPE text;
  DROP TYPE "public"."enum_emails_template";
  CREATE TYPE "public"."enum_emails_template" AS ENUM('test', 'admin-password-reset', 'contact-message', 'contact-received', 'order-confirmation', 'order-new-admin', 'order-shipped', 'order-delivered', 'account-verify', 'account-reset', 'account-exists', 'restock', 'stock-digest', 'refund');
  ALTER TABLE "emails" ALTER COLUMN "template" SET DATA TYPE "public"."enum_emails_template" USING "template"::"public"."enum_emails_template";
  DROP TYPE "public"."enum_orders_edits_settlement";`)
}
