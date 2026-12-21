import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_order_payments_status" AS ENUM('pending', 'paid', 'expired', 'stuck', 'closed');
  ALTER TYPE "public"."enum_emails_template" ADD VALUE 'order-payment-expired';
  ALTER TYPE "public"."enum_orders_edits_settlement" ADD VALUE 'payment';
  ALTER TYPE "public"."enum_orders_edits_settlement" ADD VALUE 'paidWithCredit';
  CREATE TABLE "order_payments" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order_id" integer NOT NULL,
  	"email" varchar NOT NULL,
  	"amount" numeric NOT NULL,
  	"credit_used" numeric DEFAULT 0,
  	"status" "enum_order_payments_status" DEFAULT 'pending' NOT NULL,
  	"expires_at" timestamp(3) with time zone NOT NULL,
  	"paid_at" timestamp(3) with time zone,
  	"reverted_at" timestamp(3) with time zone,
  	"edit" varchar NOT NULL,
  	"stripe_session_id" varchar,
  	"stripe_payment_intent_id" varchar,
  	"token" varchar NOT NULL,
  	"snapshot" jsonb,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "orders_edits" ADD COLUMN "credit_used" numeric DEFAULT 0;
  ALTER TABLE "orders_edits" ADD COLUMN "due" numeric DEFAULT 0;
  ALTER TABLE "orders_edits" ADD COLUMN "waived" numeric DEFAULT 0;
  ALTER TABLE "orders_edits" ADD COLUMN "reverted_at" timestamp(3) with time zone;
  ALTER TABLE "order_payments" ADD CONSTRAINT "order_payments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "order_payments_order_idx" ON "order_payments" USING btree ("order_id");
  CREATE INDEX "order_payments_email_idx" ON "order_payments" USING btree ("email");
  CREATE INDEX "order_payments_status_idx" ON "order_payments" USING btree ("status");
  CREATE UNIQUE INDEX "order_payments_edit_idx" ON "order_payments" USING btree ("edit");
  CREATE UNIQUE INDEX "order_payments_token_idx" ON "order_payments" USING btree ("token");
  CREATE INDEX "order_payments_updated_at_idx" ON "order_payments" USING btree ("updated_at");
  CREATE INDEX "order_payments_created_at_idx" ON "order_payments" USING btree ("created_at");
  CREATE INDEX "status_expiresAt_idx" ON "order_payments" USING btree ("status","expires_at");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "order_payments" CASCADE;
  ALTER TABLE "emails" ALTER COLUMN "template" SET DATA TYPE text;
  DROP TYPE "public"."enum_emails_template";
  CREATE TYPE "public"."enum_emails_template" AS ENUM('test', 'admin-password-reset', 'contact-message', 'contact-received', 'order-confirmation', 'order-new-admin', 'order-shipped', 'order-delivered', 'account-verify', 'account-reset', 'account-exists', 'restock', 'stock-digest', 'refund', 'order-edited');
  ALTER TABLE "emails" ALTER COLUMN "template" SET DATA TYPE "public"."enum_emails_template" USING "template"::"public"."enum_emails_template";
  ALTER TABLE "orders_edits" ALTER COLUMN "settlement" SET DATA TYPE text;
  DROP TYPE "public"."enum_orders_edits_settlement";
  CREATE TYPE "public"."enum_orders_edits_settlement" AS ENUM('none', 'credit', 'card');
  ALTER TABLE "orders_edits" ALTER COLUMN "settlement" SET DATA TYPE "public"."enum_orders_edits_settlement" USING "settlement"::"public"."enum_orders_edits_settlement";
  ALTER TABLE "orders_edits" DROP COLUMN "credit_used";
  ALTER TABLE "orders_edits" DROP COLUMN "due";
  ALTER TABLE "orders_edits" DROP COLUMN "waived";
  ALTER TABLE "orders_edits" DROP COLUMN "reverted_at";
  DROP TYPE "public"."enum_order_payments_status";`)
}
