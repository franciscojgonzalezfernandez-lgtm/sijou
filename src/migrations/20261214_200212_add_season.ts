import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_settings_season" AS ENUM('auto', 'autumn', 'winter', 'spring', 'summer', 'off');
  ALTER TABLE "settings" ADD COLUMN "season" "enum_settings_season" DEFAULT 'autumn' NOT NULL;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "settings" DROP COLUMN "season";
  DROP TYPE "public"."enum_settings_season";`)
}
