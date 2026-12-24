import { MAX_QUANTITY } from "@/domain/cart/cart";

import type { RestockType } from "./status";
import { type Attribute, type Combination, combinationKey } from "./variant-options";

/**
 * The product page (F-022): which variant it opens on, which variant a choice leads to, what the
 * button says and which photos show. Pure, so the server and the `VariantPicker` island agree.
 */
export interface PageVariant {
  id: number;
  sku: string;
  values: Combination;
  /** Units available now (F-013), this variant's own (F-021 D-3). */
  available: number;
  /** F-060 CA-2: `YYYY-MM-DD` it is sent by when it can be reserved; otherwise null or absent. */
  reserveUntil?: string | null;
}

export interface PageOption {
  attribute: Attribute;
  values: readonly { code: string; label: string }[];
}

/** Position of each variant's values in the product's option lists, attribute by attribute. */
function rank(variant: PageVariant, options: readonly PageOption[]): number[] {
  return options.map(({ attribute, values }) => {
    const index = values.findIndex((value) => value.code === variant.values[attribute]);
    return index === -1 ? values.length : index;
  });
}

/** Variants in the order of the product's options (sizes first, as the admin listed them). */
export function sortByOptions<V extends PageVariant>(
  variants: readonly V[],
  options: readonly PageOption[],
): V[] {
  return [...variants].sort((a, b) => {
    const ra = rank(a, options);
    const rb = rank(b, options);
    const index = ra.findIndex((value, i) => value !== rb[i]);
    return index === -1 ? a.id - b.id : (ra[index] as number) - (rb[index] as number);
  });
}

/** D-6: the first variant with stock, in option order; if none has stock, the first one. */
export function defaultVariant<V extends PageVariant>(sorted: readonly V[]): V | null {
  return sorted.find((variant) => variant.available > 0) ?? sorted[0] ?? null;
}

/** CA-4: the variant of `?v={sku}`, or `fallback` when the SKU is unknown or missing. */
export function variantBySku<V extends PageVariant>(
  variants: readonly V[],
  sku: string | null | undefined,
  fallback: V | null,
): V | null {
  return (sku && variants.find((variant) => variant.sku === sku)) || fallback;
}

/**
 * CA-4: the variant for the chosen values. When that combination does not exist, the first
 * variant (in the given order) that keeps the value just changed, so a choice never leads nowhere.
 */
export function variantFor<V extends PageVariant>(
  variants: readonly V[],
  selected: Combination,
  changed?: Attribute,
): V | null {
  const key = combinationKey(selected);
  const exact = variants.find((variant) => combinationKey(variant.values) === key);
  if (exact) return exact;
  if (!changed) return null;
  return variants.find((variant) => variant.values[changed] === selected[changed]) ?? null;
}

/** Key of one value, as `data-sold-out` uses it: `size=50ml`. */
export const valueKey = (attribute: Attribute, code: string) => `${attribute}=${code}`;

/**
 * CA-4: the values that lead to a variant without stock, keeping the other chosen values. A
 * combination that does not exist is not marked: choosing it moves to another variant.
 */
export function soldOutValues(
  variants: readonly PageVariant[],
  options: readonly { attribute: Attribute; values: readonly { code: string }[] }[],
  selected: Combination,
): Set<string> {
  const soldOut = new Set<string>();
  for (const { attribute, values } of options) {
    for (const { code } of values) {
      const variant = variantFor(variants, { ...selected, [attribute]: code });
      if (variant && variant.available <= 0) soldOut.add(valueKey(attribute, code));
    }
  }
  return soldOut;
}

export type ButtonState = "add" | "reserve" | "soldOut" | "comingBack";

/**
 * CA-5: «Añadir al carrito» with stock, «Reservar» while the shop promises a date (F-060 CA-2),
 * «Agotado» without. A replenishable product also says it comes back, with «Avísame» (F-063).
 */
export function buttonState(
  available: number,
  restockType: RestockType,
  reserveUntil?: string | null,
): ButtonState {
  if (available > 0) return "add";
  if (reserveUntil) return "reserve";
  return restockType === "limited" ? "soldOut" : "comingBack";
}

/** The most units the page lets choose: its stock, or the cart's limit to reserve (F-060 CA-3). */
export function maxUnits({
  available,
  reserveUntil,
}: Pick<PageVariant, "available" | "reserveUntil">): number {
  if (available > 0) return available;
  return reserveUntil ? MAX_QUANTITY : 1;
}

/**
 * CA-7, F-011 CA-5: which photos show for a variant, from each photo's assigned variants (none =
 * the whole product). A variant without photos of its own shows them all.
 */
export function photosShown(
  photoVariants: readonly (readonly number[])[],
  variantId: number,
): boolean[] {
  const own = photoVariants.map((ids) => ids.length === 0 || ids.includes(variantId));
  const assigned = photoVariants.some((ids, index) => ids.length > 0 && own[index]);
  return assigned ? own : photoVariants.map(() => true);
}

export type QuantityCheck =
  | { ok: true; quantity: number }
  | { ok: false; reason: "invalid" | "soldOut" | "tooMany"; available: number };

/** The quantity sent with «Añadir al carrito», checked against the variant's stock (CA-5). */
export function checkQuantity(raw: unknown, available: number): QuantityCheck {
  const quantity = typeof raw === "string" && /^[1-9]\d*$/.test(raw.trim()) ? Number(raw) : null;
  if (quantity === null) return { ok: false, reason: "invalid", available };
  if (available <= 0) return { ok: false, reason: "soldOut", available };
  if (quantity > available) return { ok: false, reason: "tooMany", available };
  return { ok: true, quantity };
}
