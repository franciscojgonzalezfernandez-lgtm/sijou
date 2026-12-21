import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/** F-044: exchanges and EU withdrawals inside the order, and the stock reasons they write. */
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_orders_exchanges_kind" AS ENUM('exchange', 'withdrawal');
  CREATE TYPE "public"."enum_orders_exchanges_reason" AS ENUM('defective', 'wrongItem', 'other');
  CREATE TYPE "public"."enum_orders_exchanges_status" AS ENUM('requested', 'received', 'replacementSent', 'closed');
  ALTER TYPE "public"."enum_stock_movements_reason" ADD VALUE 'return';
  ALTER TYPE "public"."enum_stock_movements_reason" ADD VALUE 'exchange';
  CREATE TABLE "orders_exchanges" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"kind" "enum_orders_exchanges_kind" NOT NULL,
  	"reason" "enum_orders_exchanges_reason",
  	"comment" varchar,
  	"status" "enum_orders_exchanges_status" NOT NULL,
  	"lines" jsonb,
  	"return_cost" numeric,
  	"refund_due" numeric,
  	"shipment_id" varchar,
  	"created_at" timestamp(3) with time zone NOT NULL,
  	"created_by" varchar,
  	"received_at" timestamp(3) with time zone,
  	"closed_at" timestamp(3) with time zone
  );
  
  ALTER TABLE "orders_exchanges" ADD CONSTRAINT "orders_exchanges_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "orders_exchanges_order_idx" ON "orders_exchanges" USING btree ("_order");
  CREATE INDEX "orders_exchanges_parent_id_idx" ON "orders_exchanges" USING btree ("_parent_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "orders_exchanges" CASCADE;
  ALTER TABLE "stock_movements" ALTER COLUMN "reason" SET DATA TYPE text;
  DROP TYPE "public"."enum_stock_movements_reason";
  CREATE TYPE "public"."enum_stock_movements_reason" AS ENUM('receipt', 'breakage', 'gift', 'correction', 'other', 'sale', 'expiry', 'offer');
  ALTER TABLE "stock_movements" ALTER COLUMN "reason" SET DATA TYPE "public"."enum_stock_movements_reason" USING "reason"::"public"."enum_stock_movements_reason";
  DROP TYPE "public"."enum_orders_exchanges_kind";
  DROP TYPE "public"."enum_orders_exchanges_reason";
  DROP TYPE "public"."enum_orders_exchanges_status";`)
}
