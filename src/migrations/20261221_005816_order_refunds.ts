import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_orders_refunds_source" AS ENUM('panel', 'stripe', 'shortage', 'withdrawal');
  ALTER TYPE "public"."enum_emails_template" ADD VALUE 'refund';
  CREATE TABLE "orders_refunds" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"stripe_refund_id" varchar NOT NULL,
  	"amount" numeric NOT NULL,
  	"shipping" numeric DEFAULT 0,
  	"lines" jsonb,
  	"restocked" jsonb,
  	"reason" varchar,
  	"source" "enum_orders_refunds_source" NOT NULL,
  	"exchange_id" varchar,
  	"request_id" varchar,
  	"created_at" timestamp(3) with time zone NOT NULL,
  	"created_by" varchar
  );
  
  ALTER TABLE "orders_lines" ADD COLUMN "refunded_quantity" numeric DEFAULT 0;
  UPDATE "orders_lines" SET "refunded_quantity" = "quantity" WHERE "status" = 'refunded';
  ALTER TABLE "orders_refunds" ADD CONSTRAINT "orders_refunds_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "orders_refunds_order_idx" ON "orders_refunds" USING btree ("_order");
  CREATE INDEX "orders_refunds_parent_id_idx" ON "orders_refunds" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "orders_refunds_stripe_refund_id_idx" ON "orders_refunds" USING btree ("stripe_refund_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "orders_refunds" CASCADE;
  ALTER TABLE "emails" ALTER COLUMN "template" SET DATA TYPE text;
  DROP TYPE "public"."enum_emails_template";
  CREATE TYPE "public"."enum_emails_template" AS ENUM('test', 'admin-password-reset', 'contact-message', 'contact-received', 'order-confirmation', 'order-new-admin', 'order-shipped', 'order-delivered', 'account-verify', 'account-reset', 'account-exists', 'restock', 'stock-digest');
  ALTER TABLE "emails" ALTER COLUMN "template" SET DATA TYPE "public"."enum_emails_template" USING "template"::"public"."enum_emails_template";
  ALTER TABLE "orders_lines" DROP COLUMN "refunded_quantity";
  DROP TYPE "public"."enum_orders_refunds_source";`)
}
