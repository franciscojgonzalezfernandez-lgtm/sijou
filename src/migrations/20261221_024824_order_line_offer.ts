import { MigrateUpArgs, MigrateDownArgs, sql } from "@payloadcms/db-postgres";

/** F-014 D-12: an order line sold from the lots on offer. */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "orders_lines" ADD COLUMN "offer" boolean DEFAULT false;`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "orders_lines" DROP COLUMN "offer";`);
}
