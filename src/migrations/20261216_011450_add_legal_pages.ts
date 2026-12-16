import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_pages_legal" AS ENUM('impressum', 'terms', 'privacy', 'returns', 'shipping');
  ALTER TYPE "public"."enum_pages_kind" ADD VALUE 'legal';
  ALTER TABLE "pages" ADD COLUMN "legal" "enum_pages_legal";
  ALTER TABLE "pages" ADD COLUMN "legal_version" varchar;
  ALTER TABLE "pages" ADD COLUMN "legal_date" timestamp(3) with time zone;
  ALTER TABLE "orders" ADD COLUMN "terms_version" varchar;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "pages" ALTER COLUMN "kind" SET DATA TYPE text;
  ALTER TABLE "pages" ALTER COLUMN "kind" SET DEFAULT 'text'::text;
  DROP TYPE "public"."enum_pages_kind";
  CREATE TYPE "public"."enum_pages_kind" AS ENUM('text', 'faq', 'glossary');
  ALTER TABLE "pages" ALTER COLUMN "kind" SET DEFAULT 'text'::"public"."enum_pages_kind";
  ALTER TABLE "pages" ALTER COLUMN "kind" SET DATA TYPE "public"."enum_pages_kind" USING "kind"::"public"."enum_pages_kind";
  ALTER TABLE "pages" DROP COLUMN "legal";
  ALTER TABLE "pages" DROP COLUMN "legal_version";
  ALTER TABLE "pages" DROP COLUMN "legal_date";
  ALTER TABLE "orders" DROP COLUMN "terms_version";
  DROP TYPE "public"."enum_pages_legal";`)
}
