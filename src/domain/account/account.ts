import { addLine, type Cart, type CatalogEntry } from "@/domain/cart/cart";

/**
 * F-034: the customer account's rules, free of I/O. Repeating an order (CA-4), what deleting an
 * account leaves of its orders (CA-8) and the shape of the data export (CA-7).
 */

export interface OrderLineToRepeat {
  variantId: number;
  quantity: number;
  name: string;
  kind: string;
}

export interface Repeated {
  cart: Cart;
  /** In the cart with every unit of the order. */
  added: string[];
  /** In the cart, with fewer units than the order had (the stock today). */
  short: string[];
  /** Not in the cart: sold out, no longer sold, or the cart is full. */
  missing: string[];
}

/**
 * CA-4, plan D-4: the order's product lines that can still be bought, at today's price and
 * within today's stock. A packaging option is chosen for each order, never repeated (F-016).
 */
export function repeatLines(
  cart: Cart,
  lines: readonly OrderLineToRepeat[],
  catalog: ReadonlyMap<number, CatalogEntry>,
): Repeated {
  const result: Repeated = { cart, added: [], short: [], missing: [] };
  for (const line of lines) {
    if (line.kind !== "product" || line.quantity <= 0) continue;
    const entry = catalog.get(line.variantId);
    if (!entry?.sellable || entry.available <= 0) {
      result.missing.push(line.name);
      continue;
    }
    let change = addLine(result.cart, line.variantId, line.quantity, entry.price, entry.available);
    if (!change.ok && change.reason === "tooMany" && change.available > 0) {
      change = addLine(result.cart, line.variantId, change.available, entry.price, entry.available);
      if (change.ok) {
        result.cart = change.cart;
        result.short.push(line.name);
        continue;
      }
    }
    if (change.ok) {
      result.cart = change.cart;
      result.added.push(line.name);
    } else if (change.reason === "tooMany") {
      // Still sold, but the cart already holds all of today's stock.
      result.short.push(line.name);
    } else {
      result.missing.push(line.name);
    }
  }
  return result;
}

/** CA-8: what an order keeps of its customer once the account is deleted (plan D-7). */
export interface AnonymizedOrder {
  email: string;
  shippingName: string;
  addressLine1: string;
  addressLine2: null;
  city: string;
  state: null;
  phone: null;
  company: null;
  vatId: null;
}

/** Plan D-7: never a real address; `.invalid` can never receive mail (RFC 2606). */
export const anonymousEmail = (orderId: number): string => `borrado-${orderId}@invalid`;

/**
 * CA-8, plan D-7: the personal data an order loses. Number, dates, lines, amounts, country and
 * postal code stay: the law keeps the accounts for 10 years, and VAT depends on the place.
 */
export function anonymizeOrder(orderId: number): AnonymizedOrder {
  return {
    email: anonymousEmail(orderId),
    shippingName: "—",
    addressLine1: "—",
    addressLine2: null,
    city: "—",
    state: null,
    phone: null,
    company: null,
    vatId: null,
  };
}

/** CA-8: deleting needs the account's own email typed again, whatever its case or spaces. */
export function confirmsDeletion(typed: unknown, email: string): boolean {
  return typeof typed === "string" && typed.trim().toLowerCase() === email.trim().toLowerCase();
}

export interface ExportProfile {
  name: string;
  email: string;
  locale: string;
  createdAt: string;
}

export interface ExportOrder {
  number: string;
  createdAt: string;
  status: string;
  currency: string;
  /** In Rappen, as the shop keeps it. */
  total: number;
  shipping: {
    name: string;
    addressLine1: string;
    addressLine2: string | null;
    postalCode: string;
    city: string;
    state: string | null;
    country: string;
    phone: string | null;
    company: string | null;
    vatId: string | null;
  };
  /** `unitPrice` in Rappen. */
  lines: { name: string; sku: string | null; quantity: number; unitPrice: number }[];
  parcels: {
    carrier: string;
    trackingNumber: string | null;
    shippedAt: string;
    deliveredAt: string | null;
  }[];
}

/** Bumped whenever the shape changes, so a saved export says what it holds. */
export const EXPORT_VERSION = 2;

/** CA-7, plan D-6: the downloaded file. No tokens, hashes or sessions: only the person's data. */
export function exportDocument(
  profile: ExportProfile,
  orders: readonly ExportOrder[],
  wishlist: readonly ExportWish[],
  at: Date,
  notices: readonly ExportNotice[] = [],
  addresses: readonly ExportAddress[] = [],
) {
  return {
    version: EXPORT_VERSION,
    exportedAt: at.toISOString(),
    profile,
    addresses,
    orders,
    wishlist,
    notices,
  };
}

/** CA-2, CA-7: a saved address in the export (version 2). */
export interface ExportAddress {
  name: string;
  company: string | null;
  line1: string;
  line2: string | null;
  postalCode: string;
  city: string;
  country: string;
  phone: string | null;
  isDefault: boolean;
  createdAt: string;
}

/** F-063 CA-6, F-034 CA-7: a back-in-stock notice in the export. */
export interface ExportNotice {
  product: string;
  variant: string;
  createdAt: string;
  notifiedAt: string | null;
}

/** CA-3, CA-7: a saved product in the export. */
export interface ExportWish {
  name: string;
  savedAt: string;
}

/** CA-3: how a saved product stands today. */
export type WishStatus = "available" | "soldOut" | "unavailable";

/**
 * CA-3: «no disponible» when the shop no longer shows it or it has no active variant; «agotado»
 * when it is shown but nothing is left.
 */
export function wishStatus(visible: boolean, available: readonly number[]): WishStatus {
  if (!visible || available.length === 0) return "unavailable";
  return available.some((units) => units > 0) ? "available" : "soldOut";
}
