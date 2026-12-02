/**
 * Packaging options (F-016). The cart (F-030), the checkout (F-032) and the order webhook (F-033)
 * resolve the customer's choice with these rules, always on the server (constitution IV).
 */

import { toRappen } from "@/domain/products/price";

/** An option the shop offers now: published and with stock (CA-5). */
export interface OfferedPackaging {
  /** The packaging's variant: what the cart stores and the order sells (CA-6: one per order). */
  variantId: number;
  /** CHF, may be 0 (CA-1). */
  price: number;
}

export type PackagingChoice<T extends OfferedPackaging = OfferedPackaging> =
  | { kind: "none" }
  | { kind: "chosen"; option: T }
  /** Edge case: the chosen option was switched off or sold out; the cart drops it and says so. */
  | { kind: "removed" };

/** CA-2, CA-6: no packaging, or one option for the whole order, among those offered now. */
export function resolvePackaging<T extends OfferedPackaging>(
  offered: readonly T[],
  chosenId: number | null | undefined,
): PackagingChoice<T> {
  if (chosenId === null || chosenId === undefined) return { kind: "none" };
  const option = offered.find((candidate) => candidate.variantId === chosenId);
  return option ? { kind: "chosen", option } : { kind: "removed" };
}

/** CA-3: the packaging line in Rappen; 0 when there is none. */
export function packagingAmount(choice: PackagingChoice): number {
  return choice.kind === "chosen" ? toRappen(choice.option.price) : 0;
}

/** CA-3: an amount in Rappen with the packaging added. */
export function totalWithPackaging(subtotal: number, choice: PackagingChoice): number {
  return subtotal + packagingAmount(choice);
}

/** D-4: cheapest first, then by name in the shopper's language. */
export function sortPackaging<T extends OfferedPackaging & { name: string }>(
  options: readonly T[],
  locale: string,
): T[] {
  return [...options].sort((a, b) => a.price - b.price || a.name.localeCompare(b.name, locale));
}
