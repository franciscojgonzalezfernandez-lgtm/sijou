import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_products_kind" ADD VALUE 'packaging';`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "products" ALTER COLUMN "kind" SET DATA TYPE text;
  ALTER TABLE "products" ALTER COLUMN "kind" SET DEFAULT 'standard'::text;
  DROP TYPE "public"."enum_products_kind";
  CREATE TYPE "public"."enum_products_kind" AS ENUM('standard', 'pack');
  ALTER TABLE "products" ALTER COLUMN "kind" SET DEFAULT 'standard'::"public"."enum_products_kind";
  ALTER TABLE "products" ALTER COLUMN "kind" SET DATA TYPE "public"."enum_products_kind" USING "kind"::"public"."enum_products_kind";`)
}
