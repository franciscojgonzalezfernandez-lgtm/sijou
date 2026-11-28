/**
 * Contract between the cart (F-030) and the header's cart count (F-020 CA-8). The server writes
 * the number of items to a readable cookie on every cart change; the page that changed the cart
 * also announces it with a browser event, so the header updates without a reload. Only a number,
 * no personal data.
 */
export const CART_COUNT_COOKIE = "cart_count";
export const CART_CHANGE_EVENT = "cart:change";

export interface CartChangeDetail {
  count: number;
}

/** A whole number of items, 0 or more; anything else is 0. */
export function toCartCount(value: unknown): number {
  const count = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof count === "number" && Number.isInteger(count) && count > 0 ? count : 0;
}

/** The count in a `document.cookie` string. */
export function readCartCount(cookies: string): number {
  for (const pair of cookies.split(";")) {
    const [name, ...value] = pair.trim().split("=");
    if (name === CART_COUNT_COOKIE) return toCartCount(decodeURIComponent(value.join("=")));
  }
  return 0;
}

/** The count carried by a `cart:change` event, or `null` for any other event. */
export function countFromEvent(event: Event): number | null {
  if (event.type !== CART_CHANGE_EVENT || !("detail" in event)) return null;
  const detail = (event as CustomEvent<Partial<CartChangeDetail> | null>).detail;
  return toCartCount(detail?.count);
}

/** F-030 calls this after the server confirms a cart change. */
export function notifyCartChange(count: number, target: EventTarget = window): void {
  target.dispatchEvent(
    new CustomEvent<CartChangeDetail>(CART_CHANGE_EVENT, { detail: { count: toCartCount(count) } }),
  );
}
