import "server-only";

import { randomBytes } from "node:crypto";

import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";

import {
  anonymizeOrder,
  type ExportOrder,
  exportDocument,
  type Repeated,
  repeatLines,
} from "@/domain/account/account";
import type { Cart } from "@/domain/cart/cart";
import { defaultLocale, isLocale, type Locale } from "@/i18n/locales";
import { addressesOf } from "@/lib/addresses";
import { readCartCatalog } from "@/lib/cart";
import { type MyOrder, ordersByEmail } from "@/lib/my-orders";
import { noticesOf } from "@/lib/restock-notices";

import type { Customer } from "./auth/customer";

/**
 * F-034: the account's data, always looked up from the session's verified email (plan D-1),
 * never from an id the browser sends.
 */

/** CA-1, CA-9: the customer's orders, guest ones included. */
export function accountOrders(payload: Payload, customer: Customer): Promise<MyOrder[]> {
  return ordersByEmail(payload, customer.email);
}

/**
 * CA-4, plan D-2, D-4: the order `number` of this customer, back in `cart`. Null when the number
 * is not one of the customer's orders, as if it did not exist.
 */
export async function repeatOrder(
  payload: Payload,
  customer: Customer,
  number: string,
  cart: Cart,
  locale: Locale,
): Promise<Repeated | null> {
  const order = (await accountOrders(payload, customer)).find((own) => own.number === number);
  if (!order) return null;
  const lines = order.lines.filter((line) => line.kind === "product");
  const { entries } = await readCartCatalog(
    payload,
    {
      ...cart,
      lines: lines.map((line) => ({
        variantId: line.variantId,
        quantity: line.quantity,
        seenPrice: 0,
      })),
    },
    locale,
  );
  return repeatLines(cart, order.lines, entries);
}

/** CA-5, plan D-5: the language of the account's emails. */
export async function saveAccountLocale(
  payload: Payload,
  customer: Customer,
  locale: Locale,
): Promise<void> {
  await payload.db.drizzle.execute(
    sql`UPDATE auth_user SET locale = ${locale}, updated_at = now() WHERE id = ${customer.id}`,
  );
}

const iso = (value: string | Date | null) => (value ? new Date(value).toISOString() : null);

/** CA-7, plan D-6: everything the shop keeps about the customer, without secrets. */
export async function exportAccount(payload: Payload, customer: Customer, at: Date) {
  const db = payload.db.drizzle;
  const exportLocale =
    customer.locale && isLocale(customer.locale) ? customer.locale : defaultLocale;
  const { rows: users } = await db.execute<{ created_at: string | Date }>(
    sql`SELECT created_at FROM auth_user WHERE id = ${customer.id}`,
  );
  const { rows: orders } = await db.execute<{
    id: number;
    number: string;
    created_at: string | Date;
    status: string;
    currency: string;
    total: string | number;
    shipping_name: string;
    address_line1: string;
    address_line2: string | null;
    postal_code: string;
    city: string;
    state: string | null;
    country: string;
    phone: string | null;
    company: string | null;
    vat_id: string | null;
  }>(sql`
    SELECT id, number, created_at, status, currency, total, shipping_name, address_line1,
           address_line2, postal_code, city, state, country, phone, company, vat_id
    FROM orders WHERE lower(email) = lower(${customer.email}) ORDER BY created_at DESC`);
  const ids = orders.map((order) => Number(order.id));
  // CA-3: the saved products, by name in the account's language (Spanish when it has none).
  const { rows: wishes } = await db.execute<{ name: string | null; created_at: string | Date }>(sql`
    SELECT coalesce(own.name, es.name) AS name, w.created_at
    FROM wishlist w
    LEFT JOIN products_locales own
      ON own._parent_id = w.product_id AND own._locale = ${customer.locale ?? "es"}
    LEFT JOIN products_locales es ON es._parent_id = w.product_id AND es._locale = 'es'
    WHERE w.user_id = ${customer.id} ORDER BY w.created_at DESC`);
  const [lines, parcels] =
    ids.length === 0
      ? [{ rows: [] }, { rows: [] }]
      : await Promise.all([
          db.execute<{
            order_id: number;
            name: string;
            sku: string | null;
            quantity: number;
            unit_price: string | number;
          }>(sql`
            SELECT _parent_id AS order_id, name, sku, quantity, unit_price FROM orders_lines
            WHERE _parent_id IN (${sql.join(ids, sql`, `)}) ORDER BY _parent_id, _order`),
          db.execute<{
            order_id: number;
            carrier: string;
            tracking_number: string | null;
            shipped_at: string | Date;
            delivered_at: string | Date | null;
          }>(sql`
            SELECT _parent_id AS order_id, carrier, tracking_number, shipped_at, delivered_at
            FROM orders_shipments
            WHERE _parent_id IN (${sql.join(ids, sql`, `)}) ORDER BY _parent_id, _order`),
        ]);

  const exported: ExportOrder[] = orders.map((order) => ({
    number: order.number,
    createdAt: iso(order.created_at) ?? "",
    status: order.status,
    currency: order.currency,
    total: Number(order.total),
    shipping: {
      name: order.shipping_name,
      addressLine1: order.address_line1,
      addressLine2: order.address_line2,
      postalCode: order.postal_code,
      city: order.city,
      state: order.state,
      country: order.country,
      phone: order.phone,
      company: order.company,
      vatId: order.vat_id,
    },
    lines: lines.rows
      .filter((line) => Number(line.order_id) === Number(order.id))
      .map((line) => ({
        name: line.name,
        sku: line.sku,
        quantity: Number(line.quantity),
        unitPrice: Number(line.unit_price),
      })),
    parcels: parcels.rows
      .filter((parcel) => Number(parcel.order_id) === Number(order.id))
      .map((parcel) => ({
        carrier: parcel.carrier,
        trackingNumber: parcel.tracking_number,
        shippedAt: iso(parcel.shipped_at) ?? "",
        deliveredAt: iso(parcel.delivered_at),
      })),
  }));

  return exportDocument(
    {
      name: customer.name,
      email: customer.email,
      locale: customer.locale ?? "",
      createdAt: iso(users[0]?.created_at ?? null) ?? "",
    },
    exported,
    wishes.map((wish) => ({ name: wish.name ?? "", savedAt: iso(wish.created_at) ?? "" })),
    at,
    (await noticesOf(payload, customer.id, exportLocale)).map((notice) => ({
      product: notice.product,
      variant: notice.variant,
      createdAt: notice.createdAt,
      notifiedAt: notice.notifiedAt,
    })),
    (await addressesOf(payload, customer.id)).map(({ id: _, ...address }) => address),
  );
}

/**
 * CA-8, plan D-7: deletes the account and the personal data of its orders and emails, in one
 * transaction. The orders stay, anonymized, with a new secret so old «Mis pedidos» links die.
 */
export async function deleteAccount(payload: Payload, customer: Customer): Promise<void> {
  await payload.db.drizzle.transaction(async (tx) => {
    const { rows } = await tx.execute<{ id: number }>(
      sql`SELECT id FROM orders WHERE lower(email) = lower(${customer.email}) FOR UPDATE`,
    );
    for (const { id } of rows) {
      const anonymous = anonymizeOrder(Number(id));
      await tx.execute(sql`
        UPDATE orders SET
          email = ${anonymous.email},
          shipping_name = ${anonymous.shippingName},
          address_line1 = ${anonymous.addressLine1},
          address_line2 = ${anonymous.addressLine2},
          city = ${anonymous.city},
          state = ${anonymous.state},
          phone = ${anonymous.phone},
          company = ${anonymous.company},
          vat_id = ${anonymous.vatId},
          access_token = ${randomBytes(32).toString("base64url")},
          updated_at = now()
        WHERE id = ${id}`);
      // F-061: and the links that ask about its overdue reservations.
      await tx.execute(sql`DELETE FROM reservation_choices WHERE order_id = ${id}`);
    }
    await tx.execute(sql`
      UPDATE emails SET "to" = 'borrado@invalid', data = NULL, subject = NULL, updated_at = now()
      WHERE lower("to") = lower(${customer.email})
         OR lower(data->>'email') = lower(${customer.email})`);
    await tx.execute(sql`DELETE FROM auth_user WHERE id = ${customer.id}`);
  });
}
