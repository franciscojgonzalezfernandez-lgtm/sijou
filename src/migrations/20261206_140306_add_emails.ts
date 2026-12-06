import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_emails_status" AS ENUM('pending', 'sending', 'sent', 'captured', 'failed', 'bounced');
  CREATE TYPE "public"."enum_emails_template" AS ENUM('test', 'admin-password-reset');
  CREATE TYPE "public"."enum_emails_locale" AS ENUM('es', 'en', 'de');
  CREATE TABLE "emails" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"to" varchar NOT NULL,
  	"status" "enum_emails_status" NOT NULL,
  	"subject" varchar,
  	"template" "enum_emails_template" NOT NULL,
  	"locale" "enum_emails_locale" NOT NULL,
  	"attempts" numeric DEFAULT 0 NOT NULL,
  	"next_attempt_at" timestamp(3) with time zone,
  	"sent_at" timestamp(3) with time zone,
  	"last_error" varchar,
  	"idempotency_key" varchar NOT NULL,
  	"resend_of_id" integer,
  	"requested_by" varchar,
  	"provider_id" varchar,
  	"data" jsonb,
  	"locked_until" timestamp(3) with time zone,
  	"sensitive" boolean DEFAULT false,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "emails" ADD CONSTRAINT "emails_resend_of_id_emails_id_fk" FOREIGN KEY ("resend_of_id") REFERENCES "public"."emails"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "emails_to_idx" ON "emails" USING btree ("to");
  CREATE INDEX "emails_status_idx" ON "emails" USING btree ("status");
  CREATE UNIQUE INDEX "emails_idempotency_key_idx" ON "emails" USING btree ("idempotency_key");
  CREATE INDEX "emails_resend_of_idx" ON "emails" USING btree ("resend_of_id");
  CREATE INDEX "emails_provider_id_idx" ON "emails" USING btree ("provider_id");
  CREATE INDEX "emails_updated_at_idx" ON "emails" USING btree ("updated_at");
  CREATE INDEX "emails_created_at_idx" ON "emails" USING btree ("created_at");
  CREATE INDEX "status_nextAttemptAt_idx" ON "emails" USING btree ("status","next_attempt_at");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "emails" CASCADE;
  DROP TYPE "public"."enum_emails_status";
  DROP TYPE "public"."enum_emails_template";
  DROP TYPE "public"."enum_emails_locale";`)
}
