import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_audit_log_entity" ADD VALUE 'shipping';
  CREATE TABLE "shipping_zones" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"name" varchar NOT NULL,
  	"rate" numeric NOT NULL,
  	"free_shipping_threshold" numeric
  );
  
  CREATE TABLE "shipping" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"free_shipping_threshold" numeric,
  	"demo_key" varchar,
  	"updated_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone
  );
  
  CREATE TABLE "shipping_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  ALTER TABLE "shipping_zones" ADD CONSTRAINT "shipping_zones_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."shipping"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "shipping_texts" ADD CONSTRAINT "shipping_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."shipping"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "shipping_zones_order_idx" ON "shipping_zones" USING btree ("_order");
  CREATE INDEX "shipping_zones_parent_id_idx" ON "shipping_zones" USING btree ("_parent_id");
  CREATE INDEX "shipping_texts_order_parent" ON "shipping_texts" USING btree ("order","parent_id");
  -- F-031 D-2: the general free-shipping threshold moves from settings to shipping.
  INSERT INTO "shipping" ("free_shipping_threshold", "updated_at", "created_at")
    SELECT "free_shipping_threshold", now(), now() FROM "settings"
    WHERE "free_shipping_threshold" IS NOT NULL
    ORDER BY "id" LIMIT 1;
  ALTER TABLE "settings" DROP COLUMN "free_shipping_threshold";`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "settings" ADD COLUMN "free_shipping_threshold" numeric;
  UPDATE "settings" SET "free_shipping_threshold" =
    (SELECT "free_shipping_threshold" FROM "shipping" ORDER BY "id" LIMIT 1);
  DROP TABLE "shipping_zones" CASCADE;
  DROP TABLE "shipping" CASCADE;
  DROP TABLE "shipping_texts" CASCADE;
  -- The audit log is append-only (F-018 CA-6): its 'shipping' rows stay, and so does the enum value.`)
}
