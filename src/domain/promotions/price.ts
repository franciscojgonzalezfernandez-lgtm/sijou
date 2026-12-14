import { isValidPrice, toRappen } from "@/domain/products/price";
import { isValidCompareAtPrice } from "@/domain/products/unit-price";

/**
 * F-017: automatic promotions. Pure rules on integer Rappen (constitution IV); the server feeds
 * them the promotions, the variant and where it sits in the catalogue.
 */
export const promotionTypes = ["percentage", "fixed"] as const;
export type PromotionType = (typeof promotionTypes)[number];

export const promotionTypeLabels: Record<PromotionType, string> = {
  percentage: "Porcentaje",
  fixed: "Importe fijo (CHF)",
};

export interface Promotion {
  id: number;
  name: string;
  type: PromotionType;
  /** Percent (0–100] or CHF. */
  value: number;
  products: readonly number[];
  categories: readonly number[];
  collections: readonly number[];
  /** ISO, UTC. */
  startsAt: string;
  endsAt: string;
  active: boolean;
}

/** Where a variant sits: its product, its categories with their ancestors (D-2), its collections. */
export interface PromotionTarget {
  product: number;
  categories: readonly number[];
  collections: readonly number[];
  /** Edge case: an archived product never gets a promotional price. */
  archived?: boolean;
}

/** The price of one variant as the shop shows it and an order line stores it (CA-7). */
export interface PromotedPrice {
  /** CHF the customer pays. */
  price: number;
  /** CHF struck through: the higher of the normal and the manual «before» price (CA-9). */
  compareAtPrice: number | null;
  /** Whole percent off the struck price (D-4), only with a promotion. */
  discountPercent: number | null;
  /** CHF, the variant's own price before the promotion. */
  original: number;
  /** CHF taken off `original`. */
  discount: number;
  /** `endsAt` (ISO) is when this price ends: the JSON-LD `priceValidUntil` (F-025 CA-6). */
  promotion: { id: number; name: string; endsAt: string } | null;
}

/** CA-1: a percentage in (0, 100] or a positive CHF amount, both with at most 2 decimals. */
export function isValidPromotionValue(type: unknown, value: unknown): boolean {
  if (!isValidPrice(value)) return false;
  if (type === "percentage") return value <= 100;
  return type === "fixed";
}

/** Edge case: the end comes after the start. Missing dates are a required-field error. */
export function isValidPromotionRange(
  startsAt: string | null | undefined,
  endsAt: string | null | undefined,
): boolean {
  if (!startsAt || !endsAt) return true;
  return new Date(endsAt).getTime() > new Date(startsAt).getTime();
}

/** CA-2: active, and between its start (included) and its end (excluded). */
export function isLive(promotion: Promotion, now: number): boolean {
  return (
    promotion.active &&
    new Date(promotion.startsAt).getTime() <= now &&
    now < new Date(promotion.endsAt).getTime()
  );
}

/** CA-1, D-2: the promotion reaches the variant by product, category (or an ancestor) or collection. */
export function reaches(promotion: Promotion, target: PromotionTarget): boolean {
  if (target.archived) return false;
  const any = (scope: readonly number[], ids: readonly number[]) =>
    ids.some((id) => scope.includes(id));
  return (
    promotion.products.includes(target.product) ||
    any(promotion.categories, target.categories) ||
    any(promotion.collections, target.collections)
  );
}

/** CA-4: the discounted price in Rappen, rounded to 0.05 CHF and never below 0. */
export function discountedRappen(rappen: number, promotion: Promotion): number {
  const raw =
    promotion.type === "percentage"
      ? (rappen * (100 - promotion.value)) / 100
      : rappen - toRappen(promotion.value);
  return Math.max(0, Math.round(raw / 5) * 5);
}

/** Ties go to the promotion that ends first, then to the lower id, so the choice never flips. */
function better(a: { rappen: number; promotion: Promotion }, b: typeof a): boolean {
  if (a.rappen !== b.rappen) return a.rappen < b.rappen;
  const endA = new Date(a.promotion.endsAt).getTime();
  const endB = new Date(b.promotion.endsAt).getTime();
  if (endA !== endB) return endA < endB;
  return a.promotion.id < b.promotion.id;
}

/** CA-2, CA-3, CA-9, D-4: the best live promotion for a variant, never stacked. */
export function promotedPrice(
  variant: { price: number; compareAtPrice?: number | null },
  target: PromotionTarget,
  promotions: readonly Promotion[],
  now: number,
): PromotedPrice {
  const original = toRappen(variant.price);
  let best: { rappen: number; promotion: Promotion } | null = null;
  for (const promotion of promotions) {
    if (!isLive(promotion, now) || !reaches(promotion, target)) continue;
    const candidate = { rappen: discountedRappen(original, promotion), promotion };
    if (best === null || better(candidate, best)) best = candidate;
  }

  const manual = variant.compareAtPrice ?? null;
  const validManual =
    manual !== null && isValidCompareAtPrice(variant.price, manual) ? toRappen(manual) : null;

  // A promotion that the rounding leaves at the same price is no promotion.
  if (best === null || best.rappen >= original) {
    return {
      price: variant.price,
      compareAtPrice: validManual === null ? null : validManual / 100,
      discountPercent: null,
      original: variant.price,
      discount: 0,
      promotion: null,
    };
  }

  const struck = Math.max(original, validManual ?? 0);
  return {
    price: best.rappen / 100,
    compareAtPrice: struck / 100,
    discountPercent: Math.round(((struck - best.rappen) * 100) / struck),
    original: variant.price,
    discount: (original - best.rappen) / 100,
    promotion: {
      id: best.promotion.id,
      name: best.promotion.name,
      endsAt: best.promotion.endsAt,
    },
  };
}

export const MIN_CACHE_SECONDS = 60;
export const MAX_CACHE_SECONDS = 3600;

/**
 * D-3: seconds until some active promotion starts or ends, so cached prices change on time.
 * At least a minute (no cache storm) and at most an hour (nothing pending).
 */
export function secondsToNextChange(promotions: readonly Promotion[], now: number): number {
  const next = promotions
    .filter((promotion) => promotion.active)
    .flatMap((promotion) => [promotion.startsAt, promotion.endsAt])
    .map((iso) => new Date(iso).getTime())
    .filter((ms) => ms > now)
    .reduce((soonest, ms) => Math.min(soonest, ms), Infinity);
  const seconds = Math.ceil((next - now) / 1000);
  return Math.min(MAX_CACHE_SECONDS, Math.max(MIN_CACHE_SECONDS, seconds));
}
