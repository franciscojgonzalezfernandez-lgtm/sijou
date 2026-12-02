/** Product lifecycle (F-010 CA-5). Values are stored in English; the admin shows Spanish labels. */
export const productStatuses = ["draft", "published", "hidden", "archived"] as const;

export type ProductStatus = (typeof productStatuses)[number];

export const productStatusLabels: Record<ProductStatus, string> = {
  draft: "Borrador",
  published: "Publicado",
  hidden: "Oculto",
  archived: "Archivado",
};

/** F-010 CA-7. */
export const restockTypes = ["replenishable", "limited"] as const;

export type RestockType = (typeof restockTypes)[number];

export const restockTypeLabels: Record<RestockType, string> = {
  replenishable: "Reponible",
  limited: "Edición limitada",
};

/**
 * CA-5: only published products reach the shop, whatever their stock (CA-9). F-016: a packaging
 * option is never a catalogue product, even when published (published = offered in the cart).
 */
export function isVisibleInStore(status: string | null | undefined, kind?: string | null): boolean {
  return status === "published" && kind !== "packaging";
}

/**
 * F-021 D-1: the date a product first reached the shop, for «newest first». Set on its first
 * publication and kept when it is hidden and published again.
 */
export function firstPublishedAt(
  status: string | null | undefined,
  previous: string | null | undefined,
  now: Date,
): string | null {
  if (previous) return previous;
  return isVisibleInStore(status) ? now.toISOString() : null;
}
