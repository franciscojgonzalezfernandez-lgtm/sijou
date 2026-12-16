import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_orders_lines_status" ADD VALUE 'shipped' BEFORE 'refunded';
  ALTER TYPE "public"."enum_orders_status" ADD VALUE 'reserved' BEFORE 'cancelled';
  ALTER TYPE "public"."enum_orders_status" ADD VALUE 'preparing' BEFORE 'cancelled';
  ALTER TYPE "public"."enum_orders_status" ADD VALUE 'shipped' BEFORE 'cancelled';
  ALTER TYPE "public"."enum_orders_status" ADD VALUE 'delivered' BEFORE 'cancelled';
  ALTER TYPE "public"."enum_orders_status" ADD VALUE 'refunded';
  ALTER TYPE "public"."enum_orders_status" ADD VALUE 'exchange';
  CREATE TABLE "orders_shipments" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"carrier" varchar NOT NULL,
  	"tracking_number" varchar,
  	"tracking_url" varchar,
  	"paid_by_shop" boolean DEFAULT false,
  	"line_ids" jsonb,
  	"shipped_at" timestamp(3) with time zone NOT NULL,
  	"delivered_at" timestamp(3) with time zone,
  	"created_by" varchar
  );
  
  CREATE TABLE "orders_notes" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"text" varchar NOT NULL,
  	"author" varchar,
  	"at" timestamp(3) with time zone NOT NULL
  );
  
  CREATE TABLE "orders_history" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"from" varchar,
  	"to" varchar NOT NULL,
  	"by" varchar,
  	"at" timestamp(3) with time zone NOT NULL
  );
  
  ALTER TABLE "orders" ADD COLUMN "payment_method" varchar;
  ALTER TABLE "orders_shipments" ADD CONSTRAINT "orders_shipments_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "orders_notes" ADD CONSTRAINT "orders_notes_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "orders_history" ADD CONSTRAINT "orders_history_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "orders_shipments_order_idx" ON "orders_shipments" USING btree ("_order");
  CREATE INDEX "orders_shipments_parent_id_idx" ON "orders_shipments" USING btree ("_parent_id");
  CREATE INDEX "orders_notes_order_idx" ON "orders_notes" USING btree ("_order");
  CREATE INDEX "orders_notes_parent_id_idx" ON "orders_notes" USING btree ("_parent_id");
  CREATE INDEX "orders_history_order_idx" ON "orders_history" USING btree ("_order");
  CREATE INDEX "orders_history_parent_id_idx" ON "orders_history" USING btree ("_parent_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "orders_shipments" CASCADE;
  DROP TABLE "orders_notes" CASCADE;
  DROP TABLE "orders_history" CASCADE;
  ALTER TABLE "orders_lines" ALTER COLUMN "status" SET DATA TYPE text;
  DROP TYPE "public"."enum_orders_lines_status";
  CREATE TYPE "public"."enum_orders_lines_status" AS ENUM('allocated', 'refunded');
  ALTER TABLE "orders_lines" ALTER COLUMN "status" SET DATA TYPE "public"."enum_orders_lines_status" USING "status"::"public"."enum_orders_lines_status";
  ALTER TABLE "orders" ALTER COLUMN "status" SET DATA TYPE text;
  DROP TYPE "public"."enum_orders_status";
  CREATE TYPE "public"."enum_orders_status" AS ENUM('paid', 'cancelled');
  ALTER TABLE "orders" ALTER COLUMN "status" SET DATA TYPE "public"."enum_orders_status" USING "status"::"public"."enum_orders_status";
  ALTER TABLE "orders" DROP COLUMN "payment_method";`)
}
