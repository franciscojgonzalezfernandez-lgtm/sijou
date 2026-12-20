import "server-only";

import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";

import {
  customerLineStatus,
  customerStatus,
  isAccessToken,
  safeTrackingUrl,
  type CustomerLineStatus,
  type CustomerStatus,
} from "@/domain/orders/lifecycle-emails";
import { sameOriginPath } from "@/domain/products/images";
import { serverEnv } from "@/env";

/**
 * F-041 CA-3 (plan D-4, D-5, D-11): what «Mis pedidos» shows to whoever holds an order's secret
 * link. The order of the link first, then the other orders paid with the same email. Never the
 * address, the email, the phone, prices or the payment method.
 */

export interface MyOrderLine {
  name: string;
  /** F-034 CA-4: what «Repetir pedido» adds back; only read in the account. */
  variantId: number;
  kind: string;
  quantity: number;
  status: CustomerLineStatus;
  /** CA-7: the product's first photo when it was bought, or null. */
  image: string | null;
}

export interface MyOrderParcel {
  carrier: string;
  trackingNumber: string | null;
  trackingUrl: string | null;
  shippedAt: string;
  deliveredAt: string | null;
  /** Names of what travels in it. */
  lines: string[];
}

export interface MyOrder {
  number: string;
  /** F-034 CA-1, in Rappen: shown in the account only; the secret link never shows prices. */
  total: number;
  currency: string;
  createdAt: string;
  status: CustomerStatus;
  lines: MyOrderLine[];
  parcels: MyOrderParcel[];
}

/** F-041 D-5: what the secret link may show: no prices. */
export type LinkOrder = Omit<MyOrder, "total" | "currency">;

/** More than anyone's history needs; keeps one link from reading the whole table. */
const MAX_ORDERS = 50;

interface OrderRow extends Record<string, unknown> {
  id: number;
  number: string;
  status: string;
  total: string | number;
  currency: string;
  created_at: string | Date;
}

const iso = (value: string | Date) => new Date(value).toISOString();

/**
 * The orders behind a «Mis pedidos» link, or null when the secret is not an order's. The first
 * one is the order the link belongs to.
 */
export async function myOrders(payload: Payload, token: unknown): Promise<LinkOrder[] | null> {
  if (!isAccessToken(token)) return null;
  const own = await payload.db.drizzle.execute<{ id: number; email: string }>(
    sql`SELECT id, email FROM orders WHERE access_token = ${token}`,
  );
  const owner = own.rows[0];
  if (!owner) return null;
  const orders = await ordersByEmail(payload, owner.email, owner.id);
  // D-5: the link never carries prices.
  return orders.map(({ total, currency, ...order }) => order);
}

/**
 * F-034 CA-1, CA-9 (plan D-1): every order paid with an email, newest first (`first` on top),
 * guest orders included. The account calls it with the email of its verified session only.
 */
export async function ordersByEmail(
  payload: Payload,
  email: string,
  first: number | null = null,
): Promise<MyOrder[]> {
  const db = payload.db.drizzle;
  const { rows: orders } = await db.execute<OrderRow>(sql`
    SELECT id, number, status, total, currency, created_at FROM orders
    WHERE lower(email) = lower(${email})
    ORDER BY (id = ${first ?? 0}) DESC, created_at DESC
    LIMIT ${MAX_ORDERS}`);
  if (orders.length === 0) return [];
  const ids = orders.map((order) => Number(order.id));

  const { rows: lines } = await db.execute<{
    order_id: number;
    id: string;
    name: string;
    quantity: number;
    status: string;
    variant_id: string | number;
    kind: string;
    image: string | null;
    original: string | null;
  }>(sql`
    SELECT line._parent_id AS order_id, line.id, line.name, line.quantity, line.status,
           line.variant_id, line.kind,
           media.sizes_w240_url AS image, media.url AS original
    FROM orders_lines AS line
    LEFT JOIN media ON media.id = line.image_id
    WHERE line._parent_id IN (${sql.join(ids, sql`, `)})
    ORDER BY line._parent_id, line._order`);
  const { rows: parcels } = await db.execute<{
    order_id: number;
    carrier: string;
    tracking_number: string | null;
    tracking_url: string | null;
    shipped_at: string | Date;
    delivered_at: string | Date | null;
    line_ids: unknown;
  }>(sql`
    SELECT _parent_id AS order_id, carrier, tracking_number, tracking_url, shipped_at,
           delivered_at, line_ids
    FROM orders_shipments
    WHERE _parent_id IN (${sql.join(ids, sql`, `)})
    ORDER BY _parent_id, _order`);

  const origin = serverEnv().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  return orders.map((order) => {
    const own = lines.filter((line) => Number(line.order_id) === Number(order.id));
    const names = new Map(own.map((line) => [line.id, line.name]));
    return {
      number: order.number,
      total: Number(order.total),
      currency: order.currency,
      createdAt: iso(order.created_at),
      status: customerStatus(order.status),
      lines: own.map((line) => {
        const photo = line.image ?? line.original;
        return {
          name: line.name,
          variantId: Number(line.variant_id),
          kind: line.kind,
          quantity: Number(line.quantity),
          status: customerLineStatus(line.status),
          image: photo ? sameOriginPath(photo, origin) : null,
        };
      }),
      parcels: parcels
        .filter((parcel) => Number(parcel.order_id) === Number(order.id))
        .map((parcel) => ({
          carrier: parcel.carrier,
          trackingNumber: parcel.tracking_number?.trim() || null,
          trackingUrl: safeTrackingUrl(parcel.tracking_url),
          shippedAt: iso(parcel.shipped_at),
          deliveredAt: parcel.delivered_at ? iso(parcel.delivered_at) : null,
          lines: (Array.isArray(parcel.line_ids) ? parcel.line_ids : []).flatMap((id) => {
            const name = typeof id === "string" ? names.get(id) : undefined;
            return name ? [name] : [];
          }),
        })),
    };
  });
}
