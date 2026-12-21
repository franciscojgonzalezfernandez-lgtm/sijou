import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";

import { expireProductStock } from "@/collections/shared";
import {
  type ComponentLine,
  componentErrors,
  isPack,
  isSellableComponent,
  mergeComponents,
  packStock,
  packTakes,
  packUnits,
} from "@/domain/packs/packs";
import { availableStock, zurichToday } from "@/domain/stock/lots";

import { consume, lotsByVariant, type Tx } from "./stock";

/**
 * Packs (F-015) on the server: checking components when a pack is saved, the stock of variants
 * with packs among them, a pack's contents for its page, and selling a pack.
 */

const idOf = (value: unknown): number | null => {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value !== "" && Number.isFinite(Number(value))) {
    return Number(value);
  }
  if (typeof value === "object" && value !== null && "id" in value) return idOf(value.id);
  return null;
};

/** The component rows of a product as stored or being saved, as lines with a variant. */
export function componentLines(raw: unknown): ComponentLine[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((row: unknown) => {
    if (typeof row !== "object" || row === null) return [];
    const { variant, quantity } = row as { variant?: unknown; quantity?: unknown };
    const id = idOf(variant);
    return id === null ? [] : [{ variant: id, quantity: Number(quantity) }];
  });
}

/** CA-2: merged lines, their errors, and the units they hold. */
export async function componentCheck(
  payload: Payload,
  raw: unknown,
  req?: PayloadRequest,
): Promise<{ lines: ComponentLine[]; errors: string[]; units: number }> {
  const lines = mergeComponents(componentLines(raw));
  const packVariants = new Set<number>();
  const packagingVariants = new Set<number>();
  if (lines.length > 0) {
    const { docs: variants } = await payload.find({
      collection: "variants",
      where: { id: { in: lines.map((line) => line.variant) } },
      depth: 0,
      pagination: false,
      select: { product: true },
      req,
    });
    const productIds = [...new Set(variants.map((v) => idOf(v.product)))].filter(
      (id): id is number => id !== null,
    );
    const { docs: packs } = productIds.length
      ? await payload.find({
          collection: "products",
          where: { and: [{ id: { in: productIds } }, { kind: { in: ["pack", "packaging"] } }] },
          depth: 0,
          pagination: false,
          select: { kind: true },
          req,
        })
      : { docs: [] };
    const kinds = new Map(packs.map((p) => [p.id, p.kind]));
    for (const variant of variants) {
      const product = idOf(variant.product);
      const kind = product === null ? undefined : kinds.get(product);
      if (kind === "pack") packVariants.add(variant.id);
      if (kind === "packaging") packagingVariants.add(variant.id);
    }
  }
  return {
    lines,
    errors: componentErrors(lines, packVariants, packagingVariants),
    units: packUnits(lines),
  };
}

interface ComponentState {
  variant: number;
  quantity: number;
  sku: string;
  active: boolean | null | undefined;
  product: number | null;
  status: string | null | undefined;
}

/** The components of several packs with their variant and product state, in 2 queries. */
async function componentStates(
  payload: Payload,
  packs: ReadonlyMap<number, ComponentLine[]>,
  req?: PayloadRequest,
): Promise<Map<number, ComponentState[]>> {
  const ids = [...new Set([...packs.values()].flat().map((line) => line.variant))];
  const result = new Map<number, ComponentState[]>();
  if (ids.length === 0) {
    for (const pack of packs.keys()) result.set(pack, []);
    return result;
  }
  const { docs: variants } = await payload.find({
    collection: "variants",
    where: { id: { in: ids } },
    depth: 0,
    pagination: false,
    select: { sku: true, active: true, product: true },
    req,
  });
  const productIds = [...new Set(variants.map((v) => idOf(v.product)))].filter(
    (id): id is number => id !== null,
  );
  const { docs: products } = await payload.find({
    collection: "products",
    where: { id: { in: productIds } },
    depth: 0,
    pagination: false,
    select: { status: true },
    req,
  });
  const byVariant = new Map(variants.map((v) => [v.id, v]));
  const status = new Map(products.map((p) => [p.id, p.status]));
  for (const [pack, lines] of packs) {
    result.set(
      pack,
      lines.map((line) => {
        const variant = byVariant.get(line.variant);
        const product = idOf(variant?.product);
        return {
          variant: line.variant,
          quantity: line.quantity,
          sku: variant?.sku ?? `#${line.variant}`,
          // A component that no longer exists cannot be sold.
          active: variant ? variant.active : false,
          product,
          status: product === null ? undefined : status.get(product),
        };
      }),
    );
  }
  return result;
}

export interface Availability {
  /** Units that can be sold now, per variant asked for (packs computed, CA-3). */
  available: Map<number, number>;
  /** Products whose stock decides a pack's: their stock tags go on the pack's pages. */
  componentProducts: number[];
}

/**
 * CA-3, CA-6: available units of variants, packs included. `variants` carry their product, as the
 * shop already reads them; packs cost 3 more queries, and only when there are packs.
 */
export async function availabilityOf(
  payload: Payload,
  variants: readonly { id: number; product: unknown }[],
  req?: PayloadRequest,
): Promise<Availability> {
  const productIds = [...new Set(variants.map((v) => idOf(v.product)))].filter(
    (id): id is number => id !== null,
  );
  const { docs: packDocs } = productIds.length
    ? await payload.find({
        collection: "products",
        where: { and: [{ id: { in: productIds } }, { kind: { equals: "pack" } }] },
        depth: 0,
        pagination: false,
        select: { components: true },
        req,
      })
    : { docs: [] };
  const packs = new Map(
    packDocs.map((doc) => [doc.id, mergeComponents(componentLines(doc.components))]),
  );
  const states = packs.size ? await componentStates(payload, packs, req) : new Map();
  const own = variants.filter((v) => !packs.has(idOf(v.product) ?? -1)).map((v) => v.id);
  const parts = [...states.values()].flat().map((c: ComponentState) => c.variant);
  const lots = await lotsByVariant(payload, [...new Set([...own, ...parts])]);
  const today = zurichToday();
  const stockOf = (id: number) => availableStock(lots.get(id) ?? [], today);

  const available = new Map<number, number>();
  for (const variant of variants) {
    const pack = states.get(idOf(variant.product) ?? -1) as ComponentState[] | undefined;
    available.set(
      variant.id,
      pack
        ? packStock(
            pack.map((c) => ({
              quantity: c.quantity,
              available: stockOf(c.variant),
              sellable: isSellableComponent(c.active, c.status),
            })),
          )
        : stockOf(variant.id),
    );
  }
  const componentProducts = [...states.values()]
    .flat()
    .map((c: ComponentState) => c.product)
    .filter((id): id is number => id !== null);
  return { available, componentProducts: [...new Set(componentProducts)] };
}

export interface BlockedComponent {
  sku: string;
  reason: "inactive" | "archived";
}

/** CA-6: the pack's components that cannot be sold, for the admin's notice. */
export async function unsellableComponents(
  payload: Payload,
  productId: number,
  req?: PayloadRequest,
): Promise<BlockedComponent[]> {
  const product = await payload.findByID({
    collection: "products",
    id: productId,
    depth: 0,
    select: { kind: true, components: true },
    disableErrors: true,
    req,
  });
  if (!product || !isPack(product.kind)) return [];
  const states = await componentStates(
    payload,
    new Map([[productId, mergeComponents(componentLines(product.components))]]),
    req,
  );
  return (states.get(productId) ?? []).flatMap((c): BlockedComponent[] => {
    if (isSellableComponent(c.active, c.status)) return [];
    return [{ sku: c.sku, reason: c.active === false ? "inactive" : "archived" }];
  });
}

export interface PackContentLine {
  quantity: number;
  name: string;
  /** The values of the variant, in the page's language («100 g»). */
  detail: string | null;
  /** Only for a published product (D-3): hidden ones have no page. */
  slug: string | null;
}

/** CA-5: what a pack contains, in one language, for its page. */
export async function packContents(
  payload: Payload,
  components: unknown,
  locale: string,
): Promise<PackContentLine[]> {
  const lines = mergeComponents(componentLines(components));
  if (lines.length === 0) return [];
  const { docs: variants } = await payload.find({
    collection: "variants",
    where: { id: { in: lines.map((line) => line.variant) } },
    depth: 0,
    pagination: false,
    select: { product: true, size: true, scent: true, color: true },
  });
  const productIds = [...new Set(variants.map((v) => idOf(v.product)))].filter(
    (id): id is number => id !== null,
  );
  const { docs: products } = await payload.find({
    collection: "products",
    locale: locale as "es",
    where: { id: { in: productIds } },
    depth: 0,
    pagination: false,
    select: { name: true, slug: true, status: true, options: true },
  });
  const byVariant = new Map(variants.map((v) => [v.id, v]));
  const byProduct = new Map(products.map((p) => [p.id, p]));
  return lines.flatMap((line): PackContentLine[] => {
    const variant = byVariant.get(line.variant);
    const product = byProduct.get(idOf(variant?.product) ?? -1);
    if (!variant || !product) return [];
    const labels = (product.options ?? []).flatMap((option) => {
      const code = (variant as Record<string, unknown>)[option.attribute];
      const label = (option.values ?? []).find((value) => value.code === code)?.label;
      return label ? [label] : [];
    });
    return [
      {
        quantity: line.quantity,
        name: product.name,
        detail: labels.length ? labels.join(", ") : null,
        slug: product.status === "published" ? (product.slug ?? null) : null,
      },
    ];
  });
}

/**
 * A pack's components (variant and units per pack), or `null` when the variant is not a pack.
 * Read in the caller's transaction: what `sell` takes and what an exchange puts back (F-044).
 */
export async function packParts(
  tx: Tx,
  variantId: number,
): Promise<{ variant: number; quantity: number; sellable: boolean }[] | null> {
  const { rows } = await tx.execute<{ product_id: number; kind: string | null }>(sql`
    SELECT p.id AS product_id, p.kind FROM variants v JOIN products p ON p.id = v.product_id
    WHERE v.id = ${variantId}`);
  const owner = rows[0];
  if (!owner || !isPack(owner.kind)) return null;
  const { rows: components } = await tx.execute<{
    variant_id: number;
    quantity: number;
    active: boolean | null;
    status: string | null;
  }>(sql`
    SELECT c.variant_id, c.quantity, v.active, p.status
    FROM products_components c
    JOIN variants v ON v.id = c.variant_id
    JOIN products p ON p.id = v.product_id
    WHERE c._parent_id = ${Number(owner.product_id)}`);
  return components.map((c) => ({
    variant: Number(c.variant_id),
    quantity: Number(c.quantity),
    sellable: isSellableComponent(c.active, c.status),
  }));
}

export interface Sale {
  variantId: number;
  quantity: number;
  /** The order (F-033). */
  refId?: string | null;
  /** F-044 CA-4: an exchange's replacement leaves as `exchange`, not as a sale. */
  reason?: "sale" | "exchange";
  /** F-014 D-13: an offer line leaves only from the lots on offer. */
  offer?: boolean;
}

export type SellResult = { ok: true; productIds: number[] } | { ok: false; missing: number };

class Shortage extends Error {
  constructor(readonly missing: number) {
    super(`short of ${missing} units`);
  }
}

/**
 * CA-4: sells `quantity` units of a variant. A normal variant goes to `consume()`; a pack takes
 * each component, earliest expiry first, in one savepoint: all or nothing. Pass `tx` to join the
 * caller's transaction (F-033), which then expires `stockTag` of each of `productIds` after its
 * commit, as with `consume()`.
 */
export async function sell(payload: Payload, sale: Sale, tx?: Tx): Promise<SellResult> {
  const order = {
    reason: sale.reason ?? "sale",
    refType: "order",
    refId: sale.refId ?? null,
  } as const;
  const run = async (t: Tx): Promise<SellResult> => {
    const components = await packParts(t, sale.variantId);
    if (components === null) {
      const result = await consume(
        payload,
        {
          variantId: sale.variantId,
          quantity: sale.quantity,
          ...order,
          ...(sale.offer ? { pool: "offer" as const } : {}),
        },
        t,
      );
      return result.ok
        ? { ok: true, productIds: result.productId === null ? [] : [result.productId] }
        : result;
    }
    // F-014 D-11: a pack has no lots of its own, so it is never on offer.
    if (sale.offer) return { ok: false, missing: sale.quantity };
    const lines = components.map((c) => ({ variant: c.variant, quantity: c.quantity }));
    // CA-6: a component that cannot be sold leaves the pack unavailable.
    if (lines.length === 0 || components.some((c) => !c.sellable)) {
      return { ok: false, missing: sale.quantity };
    }
    try {
      return await t.transaction(async (savepoint) => {
        const productIds = new Set<number>();
        for (const take of packTakes(lines, sale.quantity)) {
          const result = await consume(
            payload,
            { variantId: take.variant, quantity: take.quantity, ...order },
            savepoint,
          );
          if (!result.ok) throw new Shortage(result.missing);
          if (result.productId !== null) productIds.add(result.productId);
        }
        return { ok: true as const, productIds: [...productIds] };
      });
    } catch (error) {
      if (error instanceof Shortage) return { ok: false, missing: error.missing };
      throw error;
    }
  };
  if (tx) return run(tx);
  const result = await payload.db.drizzle.transaction(run);
  if (result.ok) for (const id of result.productIds) expireProductStock(id);
  return result;
}
