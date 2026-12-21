import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * F-034 CA-2: the customers' saved addresses. Outside Payload's schema, like `wishlist`
 * (F-007 D-1): gone with the account, and at most one default per account.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE "customer_address" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"user_id" text NOT NULL,
  	"name" varchar(100) NOT NULL,
  	"company" varchar(100),
  	"line1" varchar(200) NOT NULL,
  	"line2" varchar(200),
  	"postal_code" varchar(20) NOT NULL,
  	"city" varchar(100) NOT NULL,
  	"country" char(2) NOT NULL,
  	"phone" varchar(40),
  	"is_default" boolean DEFAULT false NOT NULL,
  	"created_at" timestamptz DEFAULT now() NOT NULL,
  	"updated_at" timestamptz DEFAULT now() NOT NULL
  );
  ALTER TABLE "customer_address" ADD CONSTRAINT "customer_address_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "customer_address_user_idx" ON "customer_address" USING btree ("user_id");
  CREATE UNIQUE INDEX "customer_address_one_default" ON "customer_address" USING btree ("user_id") WHERE "is_default";`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`DROP TABLE "customer_address";`)
}
