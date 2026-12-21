import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_credit_movements_reason" AS ENUM('orderEdit', 'manual', 'purchase', 'purchaseReturn');
  CREATE TABLE "credit_movements" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"email" varchar NOT NULL,
  	"amount" numeric NOT NULL,
  	"reason" "enum_credit_movements_reason" NOT NULL,
  	"order_id" integer,
  	"comment" varchar,
  	"author" varchar,
  	"created_at" timestamp(3) with time zone NOT NULL
  );
  
  ALTER TABLE "credit_movements" ADD CONSTRAINT "credit_movements_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "credit_movements_email_idx" ON "credit_movements" USING btree ("email");
  CREATE INDEX "credit_movements_order_idx" ON "credit_movements" USING btree ("order_id");
  CREATE INDEX "credit_movements_created_at_idx" ON "credit_movements" USING btree ("created_at");
  CREATE FUNCTION credit_movements_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN RAISE EXCEPTION 'credit_movements is append-only'; END $$;
  CREATE TRIGGER credit_movements_no_update_delete BEFORE UPDATE OR DELETE ON "credit_movements"
    FOR EACH ROW EXECUTE FUNCTION credit_movements_immutable();`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TRIGGER IF EXISTS credit_movements_no_update_delete ON "credit_movements";
  DROP FUNCTION IF EXISTS credit_movements_immutable();
  DROP TABLE "credit_movements" CASCADE;
  DROP TYPE "public"."enum_credit_movements_reason";`)
}
