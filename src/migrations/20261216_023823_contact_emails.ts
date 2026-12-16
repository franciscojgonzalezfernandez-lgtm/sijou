import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_emails_template" ADD VALUE 'contact-message' BEFORE 'order-confirmation';
  ALTER TYPE "public"."enum_emails_template" ADD VALUE 'contact-received' BEFORE 'order-confirmation';`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "emails" ALTER COLUMN "template" SET DATA TYPE text;
  DROP TYPE "public"."enum_emails_template";
  CREATE TYPE "public"."enum_emails_template" AS ENUM('test', 'admin-password-reset', 'order-confirmation', 'order-new-admin', 'order-shipped', 'order-delivered');
  ALTER TABLE "emails" ALTER COLUMN "template" SET DATA TYPE "public"."enum_emails_template" USING "template"::"public"."enum_emails_template";`)
}
