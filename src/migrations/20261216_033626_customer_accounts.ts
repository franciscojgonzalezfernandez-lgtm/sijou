import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_emails_template" ADD VALUE 'account-verify';
  ALTER TYPE "public"."enum_emails_template" ADD VALUE 'account-reset';
  ALTER TYPE "public"."enum_emails_template" ADD VALUE 'account-exists';`)
  // F-007 (plan D-2, D-7): Better Auth's tables for customer accounts, outside Payload's schema
  // (compiled from Better Auth's own schema with our names), and the failed sign-in log.
  await db.execute(sql`
  CREATE TABLE "auth_user" ("id" text NOT NULL PRIMARY KEY, "name" text NOT NULL, "email" text NOT NULL UNIQUE, "email_verified" boolean NOT NULL, "image" text, "created_at" timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL, "updated_at" timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL, "locale" text, "cart" text);
  CREATE TABLE "auth_session" ("id" text NOT NULL PRIMARY KEY, "expires_at" timestamptz NOT NULL, "token" text NOT NULL UNIQUE, "created_at" timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL, "updated_at" timestamptz NOT NULL, "ip_address" text, "user_agent" text, "user_id" text NOT NULL REFERENCES "auth_user" ("id") ON DELETE CASCADE);
  CREATE TABLE "auth_account" ("id" text NOT NULL PRIMARY KEY, "account_id" text NOT NULL, "provider_id" text NOT NULL, "user_id" text NOT NULL REFERENCES "auth_user" ("id") ON DELETE CASCADE, "access_token" text, "refresh_token" text, "id_token" text, "access_token_expires_at" timestamptz, "refresh_token_expires_at" timestamptz, "scope" text, "password" text, "created_at" timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL, "updated_at" timestamptz NOT NULL);
  CREATE TABLE "auth_verification" ("id" text NOT NULL PRIMARY KEY, "identifier" text NOT NULL, "value" text NOT NULL, "expires_at" timestamptz NOT NULL, "created_at" timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL, "updated_at" timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL);
  CREATE INDEX "auth_session_user_id_idx" ON "auth_session" ("user_id");
  CREATE INDEX "auth_account_user_id_idx" ON "auth_account" ("user_id");
  CREATE INDEX "auth_verification_identifier_idx" ON "auth_verification" ("identifier");
  CREATE TABLE "auth_attempts" ("id" serial PRIMARY KEY, "key" text NOT NULL, "at" timestamptz DEFAULT now() NOT NULL);
  CREATE INDEX "auth_attempts_key_at_idx" ON "auth_attempts" ("key", "at");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DROP TABLE "auth_attempts";
  DROP TABLE "auth_verification";
  DROP TABLE "auth_account";
  DROP TABLE "auth_session";
  DROP TABLE "auth_user";`)
  await db.execute(sql`
   ALTER TABLE "emails" ALTER COLUMN "template" SET DATA TYPE text;
  DROP TYPE "public"."enum_emails_template";
  CREATE TYPE "public"."enum_emails_template" AS ENUM('test', 'admin-password-reset', 'contact-message', 'contact-received', 'order-confirmation', 'order-new-admin', 'order-shipped', 'order-delivered');
  ALTER TABLE "emails" ALTER COLUMN "template" SET DATA TYPE "public"."enum_emails_template" USING "template"::"public"."enum_emails_template";`)
}
