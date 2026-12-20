import "server-only";

import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";

import { type Address, isNewDefault, MAX_ADDRESSES, nextDefault } from "@/domain/account/address";

/** F-034 CA-2: a customer's saved addresses, always by the account id of the session. */

export interface SavedAddress extends Address {
  id: number;
  isDefault: boolean;
  createdAt: string;
}

type Row = {
  id: number;
  name: string;
  company: string | null;
  line1: string;
  line2: string | null;
  postal_code: string;
  city: string;
  country: string;
  phone: string | null;
  is_default: boolean;
  created_at: string | Date;
};

const toAddress = (row: Row): SavedAddress => ({
  id: Number(row.id),
  name: row.name,
  company: row.company,
  line1: row.line1,
  line2: row.line2,
  postalCode: row.postal_code,
  city: row.city,
  country: row.country.trim(),
  phone: row.phone,
  isDefault: row.is_default,
  createdAt: new Date(row.created_at).toISOString(),
});

/** The default address first, then the newest. */
export async function addressesOf(payload: Payload, userId: string): Promise<SavedAddress[]> {
  const { rows } = await payload.db.drizzle.execute<Row>(sql`
    SELECT id, name, company, line1, line2, postal_code, city, country, phone, is_default,
           created_at
    FROM customer_address WHERE user_id = ${userId}
    ORDER BY is_default DESC, created_at DESC, id DESC`);
  return rows.map(toAddress);
}

export type AddressWrite = "saved" | "full" | "gone";

/**
 * Adds an address, or changes the one with `id` when it belongs to the account. Making it the
 * default takes the mark from the others in the same transaction.
 */
export async function saveAddress(
  payload: Payload,
  userId: string,
  address: Address,
  options: { id: number | null; makeDefault: boolean },
): Promise<AddressWrite> {
  return payload.db.drizzle.transaction(async (tx) => {
    // One account's writes queue behind each other: the count and the default stay right.
    await tx.execute(sql`SELECT id FROM auth_user WHERE id = ${userId} FOR UPDATE`);
    const { rows } = await tx.execute<{ id: number; is_default: boolean }>(
      sql`SELECT id, is_default FROM customer_address WHERE user_id = ${userId}`,
    );
    const own = options.id === null ? null : rows.find((row) => Number(row.id) === options.id);
    if (options.id !== null && !own) return "gone";
    if (!own && rows.length >= MAX_ADDRESSES) return "full";
    const makeDefault = own
      ? options.makeDefault || own.is_default
      : isNewDefault(rows.length, options.makeDefault);
    if (makeDefault) {
      await tx.execute(sql`
        UPDATE customer_address SET is_default = false, updated_at = now()
        WHERE user_id = ${userId} AND is_default`);
    }
    if (own) {
      await tx.execute(sql`
        UPDATE customer_address SET
          name = ${address.name}, company = ${address.company}, line1 = ${address.line1},
          line2 = ${address.line2}, postal_code = ${address.postalCode}, city = ${address.city},
          country = ${address.country}, phone = ${address.phone}, is_default = ${makeDefault},
          updated_at = now()
        WHERE id = ${own.id} AND user_id = ${userId}`);
    } else {
      await tx.execute(sql`
        INSERT INTO customer_address
          (user_id, name, company, line1, line2, postal_code, city, country, phone, is_default)
        VALUES (${userId}, ${address.name}, ${address.company}, ${address.line1},
          ${address.line2}, ${address.postalCode}, ${address.city}, ${address.country},
          ${address.phone}, ${makeDefault})`);
    }
    return "saved";
  });
}

/** CA-2: «Predeterminada». Nothing happens for an address of another account. */
export async function makeDefaultAddress(
  payload: Payload,
  userId: string,
  id: number,
): Promise<void> {
  await payload.db.drizzle.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM auth_user WHERE id = ${userId} FOR UPDATE`);
    const { rows } = await tx.execute<{ id: number }>(
      sql`SELECT id FROM customer_address WHERE id = ${id} AND user_id = ${userId}`,
    );
    if (rows.length === 0) return;
    await tx.execute(sql`
      UPDATE customer_address SET is_default = (id = ${id}), updated_at = now()
      WHERE user_id = ${userId} AND (is_default OR id = ${id})`);
  });
}

/** CA-2: «Borrar». When it was the default, the newest of the others takes its place. */
export async function deleteAddress(payload: Payload, userId: string, id: number): Promise<void> {
  await payload.db.drizzle.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM auth_user WHERE id = ${userId} FOR UPDATE`);
    await tx.execute(sql`DELETE FROM customer_address WHERE id = ${id} AND user_id = ${userId}`);
    const { rows } = await tx.execute<{
      id: number;
      is_default: boolean;
      created_at: string | Date;
    }>(sql`SELECT id, is_default, created_at FROM customer_address WHERE user_id = ${userId}`);
    const next = nextDefault(
      rows.map((row) => ({
        id: Number(row.id),
        isDefault: row.is_default,
        createdAt: new Date(row.created_at),
      })),
    );
    if (next !== null) {
      await tx.execute(
        sql`UPDATE customer_address SET is_default = true, updated_at = now() WHERE id = ${next}`,
      );
    }
  });
}
