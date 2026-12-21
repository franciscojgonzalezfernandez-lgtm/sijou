import { MigrateUpArgs, MigrateDownArgs, sql } from "@payloadcms/db-postgres";

/**
 * F-045 phase 2: the part of an order paid with store credit, and the credit held while a
 * Stripe session is open (plan D-8). Holds are not a Payload collection: only the server writes
 * and reads them, like the stock locks.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" ADD COLUMN "credit" numeric DEFAULT 0 NOT NULL;
   CREATE TABLE "credit_holds" (
     "session_id" varchar PRIMARY KEY NOT NULL,
     "email" varchar NOT NULL,
     "amount" integer NOT NULL CHECK ("amount" > 0),
     "expires_at" timestamp(3) with time zone NOT NULL,
     "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
   );
   CREATE INDEX "credit_holds_email_idx" ON "credit_holds" USING btree ("email");`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "credit_holds";
   ALTER TABLE "orders" DROP COLUMN "credit";`);
}
