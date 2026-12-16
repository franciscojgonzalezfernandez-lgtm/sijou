import config from "@payload-config";
import { sql } from "@payloadcms/db-postgres";
import { headers } from "next/headers";
import { getPayload } from "payload";

import { type Cart, parseCart, serializeCart } from "@/domain/cart/cart";

import { getAuth } from "./server";

/** Better Auth's session cookie, with the `__Secure-` prefix it takes over HTTPS (D-3). */
export const SESSION_COOKIES = ["sijou.session_token", "__Secure-sijou.session_token"] as const;

export interface Customer {
  id: string;
  name: string;
  email: string;
  locale: string | null;
}

/** The signed-in customer of this request, or null. Never an administrator (D-1). */
export async function currentCustomer(): Promise<Customer | null> {
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;
  const { id, name, email, locale } = session.user;
  return { id, name, email, locale: locale ?? null };
}

/** D-9: the cart kept in the account. */
export async function readAccountCart(userId: string): Promise<Cart> {
  const payload = await getPayload({ config });
  const { rows } = await payload.db.drizzle.execute<{ cart: string | null }>(
    sql`SELECT cart FROM auth_user WHERE id = ${userId}`,
  );
  return parseCart(rows[0]?.cart);
}

export async function saveAccountCart(userId: string, cart: Cart): Promise<void> {
  const payload = await getPayload({ config });
  await payload.db.drizzle.execute(
    sql`UPDATE auth_user SET cart = ${serializeCart(cart)}, updated_at = now() WHERE id = ${userId}`,
  );
}
