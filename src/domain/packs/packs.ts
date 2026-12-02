/**
 * Predefined packs (F-015). A pack is a product of kind `pack` with a single variant and no lots:
 * its stock comes from its components, and selling it takes stock from each component.
 * F-016: a packaging option is a product of kind `packaging`, kept out of the shop's catalogue.
 */

export const productKinds = ["standard", "pack", "packaging"] as const;

export type ProductKind = (typeof productKinds)[number];

export const productKindLabels: Record<ProductKind, string> = {
  standard: "Producto",
  pack: "Pack",
  packaging: "Packaging",
};

/** CA-7: packs are never reserved (F-060) and never offer «Avísame» (F-063). */
export function isPack(kind: string | null | undefined): boolean {
  return kind === "pack";
}

/** F-016 D-2: packaging options wrap the whole order and never appear in the catalogue. */
export function isPackaging(kind: string | null | undefined): boolean {
  return kind === "packaging";
}

/** CA-2: at least this many units in total. */
export const MIN_PACK_UNITS = 2;

export interface ComponentLine {
  variant: number;
  quantity: number;
}

/** Edge case: lines with the same variant become one, in the order the variant first appears. */
export function mergeComponents(lines: readonly ComponentLine[]): ComponentLine[] {
  const merged = new Map<number, number>();
  for (const line of lines)
    merged.set(line.variant, (merged.get(line.variant) ?? 0) + line.quantity);
  return [...merged].map(([variant, quantity]) => ({ variant, quantity }));
}

/**
 * CA-2: what is wrong with a pack's components, in Spanish, for the admin. Checked on every save;
 * the minimum of units is a publish requirement (`packUnits`), so a draft pack can be half done.
 */
export function componentErrors(
  lines: readonly ComponentLine[],
  packVariants: ReadonlySet<number>,
  packagingVariants: ReadonlySet<number> = new Set(),
): string[] {
  const errors: string[] = [];
  if (lines.some((line) => !Number.isInteger(line.quantity) || line.quantity < 1)) {
    errors.push("Cada componente necesita una cantidad entera, 1 o más.");
  }
  if (lines.some((line) => packVariants.has(line.variant))) {
    errors.push("Un pack no puede contener otro pack.");
  }
  // F-016: packaging wraps an order, it is never part of a pack.
  if (lines.some((line) => packagingVariants.has(line.variant))) {
    errors.push("Un pack solo puede contener productos.");
  }
  return errors;
}

/** CA-2: units in the pack, counting only valid quantities. */
export function packUnits(lines: readonly ComponentLine[]): number {
  return lines.reduce(
    (sum, line) => sum + (Number.isInteger(line.quantity) && line.quantity > 0 ? line.quantity : 0),
    0,
  );
}

/**
 * CA-6, D-3: a component can be sold inside a pack unless its variant is switched off or its
 * product is archived. Hidden and draft products count (a mini size sold only in packs).
 */
export function isSellableComponent(
  variantActive: boolean | null | undefined,
  productStatus: string | null | undefined,
): boolean {
  return variantActive !== false && productStatus !== "archived";
}

export interface ComponentStock {
  quantity: number;
  /** Units of the component variant that can be sold now (F-013, no expired lots). */
  available: number;
  sellable: boolean;
}

/**
 * CA-3, CA-6: packs that can be sold, the smallest of (component stock ÷ quantity) rounded down;
 * 0 when a component cannot be sold, or when there are no components.
 */
export function packStock(components: readonly ComponentStock[]): number {
  if (components.length === 0) return 0;
  let stock = Number.POSITIVE_INFINITY;
  for (const component of components) {
    if (!component.sellable || component.quantity < 1) return 0;
    stock = Math.min(stock, Math.floor(Math.max(0, component.available) / component.quantity));
  }
  return stock;
}

/**
 * CA-4, D-4: units taken from each component variant to sell `quantity` packs, ordered by variant
 * id, so two sales of packs sharing components lock rows in the same order.
 */
export function packTakes(components: readonly ComponentLine[], quantity: number): ComponentLine[] {
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new RangeError(`quantity must be a positive integer, got ${quantity}`);
  }
  return mergeComponents(components)
    .map((line) => ({ variant: line.variant, quantity: line.quantity * quantity }))
    .sort((a, b) => a.variant - b.variant);
}
