import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * F-034 CA-3: the customers' wishlists. Outside Payload's schema, like the `auth_*` tables
 * (F-007 D-1): one row per account and product, gone with either.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE "wishlist" (
  	"user_id" text NOT NULL,
  	"product_id" integer NOT NULL,
  	"created_at" timestamptz DEFAULT now() NOT NULL,
  	CONSTRAINT "wishlist_pk" PRIMARY KEY ("user_id", "product_id")
  );
  ALTER TABLE "wishlist" ADD CONSTRAINT "wishlist_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "wishlist" ADD CONSTRAINT "wishlist_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "wishlist_product_idx" ON "wishlist" USING btree ("product_id");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`DROP TABLE "wishlist";`)
}
