import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * F-061 D-1, D-4. `reservation_choices` lives outside Payload's schema, like `restock_notices`: one
 * row per reserved line and latest date, with the secret of its link and the refund's idempotency
 * key (`request_id`).
 */
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_emails_template" ADD VALUE 'reservation-overdue';
  ALTER TYPE "public"."enum_emails_template" ADD VALUE 'reservation-new-date';
  ALTER TABLE "settings" ADD COLUMN "reservation_warning_days" numeric DEFAULT 7;
  CREATE TABLE "reservation_choices" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order_id" integer NOT NULL,
  	"line_id" varchar NOT NULL,
  	"until" date NOT NULL,
  	"token" text NOT NULL,
  	"request_id" uuid NOT NULL,
  	"choice" text,
  	"chosen_at" timestamptz,
  	"notified_at" timestamptz,
  	"created_at" timestamptz DEFAULT now() NOT NULL,
  	CONSTRAINT "reservation_choices_choice" CHECK ("choice" IN ('wait', 'cancel'))
  );
  ALTER TABLE "reservation_choices" ADD CONSTRAINT "reservation_choices_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;
  CREATE UNIQUE INDEX "reservation_choices_token_idx" ON "reservation_choices" USING btree ("token");
  CREATE UNIQUE INDEX "reservation_choices_line_until_idx" ON "reservation_choices" USING btree ("line_id", "until");
  CREATE INDEX "reservation_choices_order_idx" ON "reservation_choices" USING btree ("order_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "reservation_choices";
  DELETE FROM "emails" WHERE "template" IN ('reservation-overdue', 'reservation-new-date');
  ALTER TABLE "emails" ALTER COLUMN "template" SET DATA TYPE text;
  DROP TYPE "public"."enum_emails_template";
  CREATE TYPE "public"."enum_emails_template" AS ENUM('test', 'admin-password-reset', 'contact-message', 'contact-received', 'order-confirmation', 'order-new-admin', 'order-shipped', 'order-delivered', 'account-verify', 'account-reset', 'account-exists', 'restock', 'stock-digest', 'refund', 'order-edited', 'order-payment-expired', 'reservation-ready');
  ALTER TABLE "emails" ALTER COLUMN "template" SET DATA TYPE "public"."enum_emails_template" USING "template"::"public"."enum_emails_template";
  ALTER TABLE "settings" DROP COLUMN "reservation_warning_days";`)
}
