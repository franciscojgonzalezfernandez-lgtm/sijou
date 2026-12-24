/**
 * F-030: the guest cart (D-1). Pure rules on integer Rappen (constitution IV). The cookie only
 * carries variant ids, quantities and the price the customer saw; the server reads everything
 * else again on every request and rebuilds the cart with `reconcile`.
 */

/** CA-8: a guest cart lives 30 days from its last change. */
export const CART_MAX_AGE = 60 * 60 * 24 * 30;
/** Limits against abuse (plan): lines per cart and units per line, on top of the stock. */
export const MAX_LINES = 50;
export const MAX_QUANTITY = 99;
const VERSION = 1;

export interface CartLine {
  variantId: number;
  quantity: number;
  /** Rappen: the price the customer saw when adding, to say when it changed (edge case). */
  seenPrice: number;
  /**
   * F-014 D-10: sold from the lots on offer. A line is its variant and its pool: the same variant
   * may be in the cart twice, once of each.
   */
  offer?: boolean;
  /** F-060 D-2: a prepaid reservation of a sold-out variant. Never together with `offer`. */
  reserve?: boolean;
}

/** Where a line's units come from: stock, the lots on offer (F-014) or the next lot (F-060). */
export type LinePool = "normal" | "offer" | "reserve";

type Pooled = Pick<CartLine, "offer" | "reserve">;

export const poolOf = (line: Pooled): LinePool =>
  line.offer ? "offer" : line.reserve ? "reserve" : "normal";

const POOL_FIELDS: Record<LinePool, Pooled> = {
  normal: {},
  offer: { offer: true },
  reserve: { reserve: true },
};
/** The pool in the cookie; a normal line has none. */
const POOL_CODES: Partial<Record<LinePool, number>> = { offer: 1, reserve: 2 };

/** F-014 D-10: a line's unique key, for the page and its forms. */
export const lineKey = (line: Pooled & { variantId: number }): string => {
  const pool = poolOf(line);
  return pool === "normal" ? String(line.variantId) : `${line.variantId}-${pool}`;
};

/** F-014 D-10: the line of `variantId` in that pool. */
export const isLine = (line: CartLine, variantId: number, pool: LinePool = "normal"): boolean =>
  line.variantId === variantId && poolOf(line) === pool;

export interface Cart {
  lines: readonly CartLine[];
  /** ISO code of the shipping country (CA-4), checked against the rules on every read. */
  country: string | null;
  /** The packaging option's variant (F-016), checked against the offer on every read. */
  packaging: number | null;
}

export const EMPTY_CART: Cart = { lines: [], country: null, packaging: null };

const isId = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const isRappen = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function decode(raw: string): unknown {
  try {
    const base64 = raw.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

function encode(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * The cookie's value: `{ v: 1, l: [[variantId, quantity, seenPrice, offer?]], c: country,
 * p: packaging }` in base64url; `offer` is `1` on a line from «Ofertas», `2` on a reservation and
 * absent otherwise (F-014 D-10, F-060 D-2). Anything that does not fit is dropped without a word; a broken cookie or another
 * version is an empty cart.
 */
export function parseCart(raw: string | null | undefined): Cart {
  if (!raw) return EMPTY_CART;
  const data = decode(raw);
  if (typeof data !== "object" || data === null || !("v" in data) || data.v !== VERSION) {
    return EMPTY_CART;
  }
  const record = data as { l?: unknown; c?: unknown; p?: unknown };
  const lines: CartLine[] = [];
  for (const entry of Array.isArray(record.l) ? (record.l as unknown[]) : []) {
    if (lines.length === MAX_LINES) break;
    if (!Array.isArray(entry)) continue;
    const [variantId, quantity, seenPrice, code] = entry as unknown[];
    if (!isId(variantId) || !isId(quantity) || quantity > MAX_QUANTITY || !isRappen(seenPrice)) {
      continue;
    }
    const pool: LinePool = code === 1 ? "offer" : code === 2 ? "reserve" : "normal";
    if (lines.some((line) => isLine(line, variantId, pool))) continue;
    lines.push({ variantId, quantity, seenPrice, ...POOL_FIELDS[pool] });
  }
  const country = typeof record.c === "string" && /^[A-Z]{2}$/.test(record.c) ? record.c : null;
  const packaging = isId(record.p) ? record.p : null;
  return { lines, country, packaging };
}

export function serializeCart(cart: Cart): string {
  return encode({
    v: VERSION,
    l: cart.lines.map((line) => {
      const code = POOL_CODES[poolOf(line)];
      const own = [line.variantId, line.quantity, line.seenPrice];
      return code === undefined ? own : [...own, code];
    }),
    c: cart.country,
    p: cart.packaging,
  });
}

/** F-020 CA-8: what the header shows, the units in the cart. */
export function cartCount(cart: Cart): number {
  return cart.lines.reduce((sum, line) => sum + line.quantity, 0);
}

export type CartChange =
  | { ok: true; cart: Cart }
  /**
   * `available`: how many more units can go in this line (0 when sold out, at the limit, the cart
   * is full or the line is missing).
   */
  | { ok: false; reason: "soldOut" | "tooMany" | "full" | "missing"; available: number };

/** The most units a line may hold: the stock, and never more than 99. */
const ceiling = (available: number) => Math.min(Math.max(0, available), MAX_QUANTITY);

/**
 * CA-1, CA-3, HU-1: adds `quantity` units at `price` (Rappen). An existing line grows, and the
 * stock counts what is already in the cart. `pool`: the line of «Ofertas» (F-014 D-10) or the
 * reservation (F-060 D-2), whose `available` is the technical limit: it has no other (CA-3).
 */
export function addLine(
  cart: Cart,
  variantId: number,
  quantity: number,
  price: number,
  available: number,
  pool: LinePool = "normal",
): CartChange {
  const existing = cart.lines.find((line) => isLine(line, variantId, pool));
  const inCart = existing?.quantity ?? 0;
  const limit = ceiling(available);
  if (available <= 0) return { ok: false, reason: "soldOut", available: 0 };
  if (inCart + quantity > limit) {
    return { ok: false, reason: "tooMany", available: Math.max(0, limit - inCart) };
  }
  if (!existing && cart.lines.length >= MAX_LINES)
    return { ok: false, reason: "full", available: 0 };
  const lines = existing
    ? cart.lines.map((line) =>
        line === existing
          ? { variantId, quantity: inCart + quantity, seenPrice: price, ...POOL_FIELDS[pool] }
          : line,
      )
    : [...cart.lines, { variantId, quantity, seenPrice: price, ...POOL_FIELDS[pool] }];
  return { ok: true, cart: { ...cart, lines } };
}

/** CA-2, CA-3: a new quantity for a line, within the stock; 0 removes it. */
export function setQuantity(
  cart: Cart,
  variantId: number,
  quantity: number,
  available: number,
  pool: LinePool = "normal",
): CartChange {
  if (!cart.lines.some((line) => isLine(line, variantId, pool))) {
    return { ok: false, reason: "missing", available: 0 };
  }
  if (quantity === 0) return { ok: true, cart: removeLine(cart, variantId, pool) };
  const limit = ceiling(available);
  if (limit === 0) return { ok: false, reason: "soldOut", available: 0 };
  if (quantity > limit) return { ok: false, reason: "tooMany", available: limit };
  const lines = cart.lines.map((line) =>
    isLine(line, variantId, pool) ? { ...line, quantity } : line,
  );
  return { ok: true, cart: { ...cart, lines } };
}

/** CA-2. */
export function removeLine(cart: Cart, variantId: number, pool: LinePool = "normal"): Cart {
  return { ...cart, lines: cart.lines.filter((line) => !isLine(line, variantId, pool)) };
}

/** CA-4. */
export function setCountry(cart: Cart, country: string | null): Cart {
  return { ...cart, country };
}

/** F-016 CA-2. */
export function setPackaging(cart: Cart, packaging: number | null): Cart {
  return { ...cart, packaging };
}

/**
 * CA-1, D-2: the account's cart and the guest's, added up by variant and pool (F-014 D-10) (at most 99 a line and 50
 * lines). The account's country and packaging win when it has them. F-007 calls it on sign-in;
 * the stock is checked again by `reconcile` on the next read.
 */
export function mergeCarts(account: Cart, guest: Cart): Cart {
  const lines = account.lines.map((line) => ({ ...line }));
  for (const line of guest.lines) {
    const same = lines.find((own) => isLine(own, line.variantId, poolOf(line)));
    if (same) same.quantity = Math.min(MAX_QUANTITY, same.quantity + line.quantity);
    else if (lines.length < MAX_LINES) lines.push({ ...line });
  }
  return {
    lines,
    country: account.country ?? guest.country,
    packaging: account.packaging ?? guest.packaging,
  };
}

/** What the server read for one variant, right now (constitution IV). */
export interface CatalogEntry {
  /** Published product, active variant, not a packaging option (CA-6). */
  sellable: boolean;
  /** Units that can be sold now (F-015 for packs). */
  available: number;
  /** Rappen, what the customer pays (with the promotion, F-017). */
  price: number;
  /** Rappen, the variant's own price before the promotion. */
  original: number;
  /** F-060 CA-1: the latest day a reservation of it would be sent, or null: it cannot be. */
  reserveUntil?: string | null;
}

export type LineStatus =
  | "ok"
  /** CA-3: the stock fell below the quantity; the line now holds what is left. */
  | "clamped"
  /** CA-3: no stock left; marked, not counted, and the customer can remove it. */
  | "soldOut"
  /** CA-6: unpublished, deactivated, deleted or not for sale; marked and not counted. */
  | "unavailable";

export interface ReconciledLine {
  variantId: number;
  /** F-014 D-10: a line of «Ofertas». */
  offer: boolean;
  status: LineStatus;
  /** The quantity that counts (after clamping). */
  quantity: number;
  /** What the customer had asked for, to say what changed. */
  requested: number;
  /** The most units this line can hold now (stock and 99); 0 when sold out or unavailable. */
  limit: number;
  /** Rappen per unit, 0 when the line is unavailable. */
  price: number;
  original: number;
  /** Edge case: the price the customer saw, when it is no longer the price. */
  previousPrice: number | null;
  /** F-060 D-2: a reservation, and the latest day it is sent (`YYYY-MM-DD`) while it counts. */
  reserve?: true;
  reservedUntil?: string;
  /** F-060 D-2: it was a reservation and there is stock again, so it is bought normally. */
  restocked?: true;
}

export interface Reconciled {
  lines: ReconciledLine[];
  /** The cookie as it should be now: quantities clamped, prices seen up to date (D-4). */
  cart: Cart;
  /** True when `cart` differs from the cookie that came in. */
  changed: boolean;
}

/**
 * F-060 D-2: the reservations whose variant has stock again, as normal lines (added to the one
 * the cart may already have).
 */
function backInStock(
  lines: readonly CartLine[],
  catalog: ReadonlyMap<number, CatalogEntry | undefined>,
): { line: CartLine; restocked: boolean }[] {
  const result: { line: CartLine; restocked: boolean }[] = [];
  for (const line of lines) {
    const restocked = line.reserve === true && (catalog.get(line.variantId)?.available ?? 0) > 0;
    const { variantId, quantity, seenPrice } = line;
    const own = restocked ? { variantId, quantity, seenPrice } : line;
    const twin = result.find((other) => isLine(other.line, variantId, poolOf(own)));
    if (twin) {
      twin.line = {
        ...twin.line,
        quantity: Math.min(MAX_QUANTITY, twin.line.quantity + quantity),
      };
      twin.restocked = true;
    } else result.push({ line: own, restocked });
  }
  return result;
}

/**
 * CA-3, CA-6, edge case: the cart against what the server read now. A line of «Ofertas» is read
 * in `offers`, its price and units from the lots on offer (F-014 D-11). A reservation has no
 * stock to run out of: it counts while its variant can be reserved (F-060 D-2).
 */
export function reconcile(
  cart: Cart,
  catalog: ReadonlyMap<number, CatalogEntry | undefined>,
  offers: ReadonlyMap<number, CatalogEntry | undefined> = new Map(),
): Reconciled {
  let changed = false;
  const corrected: CartLine[] = [];
  const lines = backInStock(cart.lines, catalog).map(({ line, restocked }): ReconciledLine => {
    const offer = line.offer === true;
    const entry = (offer ? offers : catalog).get(line.variantId);
    const kind = {
      ...(line.reserve ? { reserve: true as const } : {}),
      ...(restocked ? { restocked: true as const } : {}),
    };
    if (restocked) changed = true;
    if (!entry?.sellable) {
      corrected.push(line);
      return {
        variantId: line.variantId,
        offer,
        status: "unavailable",
        quantity: line.quantity,
        requested: line.quantity,
        limit: 0,
        price: 0,
        original: 0,
        previousPrice: null,
        ...kind,
      };
    }
    const until = line.reserve ? (entry.reserveUntil ?? null) : null;
    const limit = ceiling(line.reserve ? (until ? MAX_QUANTITY : 0) : entry.available);
    const status: LineStatus = limit === 0 ? "soldOut" : line.quantity > limit ? "clamped" : "ok";
    const quantity = status === "clamped" ? limit : line.quantity;
    const previousPrice = line.seenPrice === entry.price ? null : line.seenPrice;
    if (quantity !== line.quantity || previousPrice !== null) changed = true;
    corrected.push({ ...line, quantity, seenPrice: entry.price });
    return {
      variantId: line.variantId,
      offer,
      status,
      quantity,
      requested: line.quantity,
      limit,
      price: entry.price,
      original: entry.original,
      previousPrice,
      ...kind,
      ...(until ? { reservedUntil: until } : {}),
    };
  });
  return { lines, cart: { ...cart, lines: corrected }, changed };
}

/** A line counts for the totals unless it is sold out or unavailable (CA-3, CA-6). */
export const counts = (line: ReconciledLine): boolean =>
  line.status === "ok" || line.status === "clamped";

/**
 * F-060 CA-6: what a cart would become: one order of either kind, or two (`mixed`) paid at once.
 * Only the lines that count.
 */
export function cartKind(lines: readonly ReconciledLine[]): "sale" | "reservation" | "mixed" {
  const counted = lines.filter(counts);
  if (!counted.some((line) => line.reserve)) return "sale";
  return counted.every((line) => line.reserve) ? "reservation" : "mixed";
}

/** Rappen: the line's subtotal at the price the customer pays. */
export const lineTotal = (line: ReconciledLine): number =>
  counts(line) ? line.price * line.quantity : 0;

export interface Merchandise {
  /** Rappen, the counted lines at their own price (before promotions). */
  subtotal: number;
  /** Rappen the promotions take off (the «Descuentos» row). */
  discounts: number;
}

/** CA-5: what the products cost. Shipping is quoted on `subtotal − discounts` (F-031 D-3). */
export function merchandise(lines: readonly ReconciledLine[]): Merchandise {
  let subtotal = 0;
  let paid = 0;
  for (const line of lines) {
    if (!counts(line)) continue;
    subtotal += line.original * line.quantity;
    paid += line.price * line.quantity;
  }
  return { subtotal, discounts: subtotal - paid };
}

export interface CartTotals extends Merchandise {
  packaging: number;
  /** `null` while no country is chosen or the country is not shipped to. */
  shipping: number | null;
  total: number;
}

/** CA-5: subtotal − discounts + packaging + shipping, all in Rappen. */
export function cartTotals(
  goods: Merchandise,
  packaging: number,
  shipping: number | null,
): CartTotals {
  return {
    ...goods,
    packaging,
    shipping,
    total: goods.subtotal - goods.discounts + packaging + (shipping ?? 0),
  };
}
