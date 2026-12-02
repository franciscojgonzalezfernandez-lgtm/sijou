"use server";

import config from "@payload-config";
import { getTranslations } from "next-intl/server";
import { getPayload } from "payload";

import { checkQuantity, variantFor } from "@/domain/products/product-page";
import { isVisibleInStore } from "@/domain/products/status";
import { ATTRIBUTES, type Combination, valuesOf } from "@/domain/products/variant-options";
import { defaultLocale, isLocale } from "@/i18n/locales";
import { availabilityOf } from "@/lib/packs";

export interface CartResult {
  ok: boolean;
  /** Said in the page's live region. */
  message: string;
}

/**
 * «Añadir al carrito» (CA-5, D-3). Checks the chosen variant and quantity on the server, from the
 * attribute values sent (so it works without JavaScript). The cart itself comes with F-030, which
 * replaces the last step: until then the shop says it is coming soon.
 */
export async function addToCart(formData: FormData): Promise<CartResult> {
  const raw = formData.get("locale");
  const locale = typeof raw === "string" && isLocale(raw) ? raw : defaultLocale;
  const t = await getTranslations({ locale, namespace: "Product" });
  const productId = Number(formData.get("product"));
  const unavailable = { ok: false, message: t("unavailable") };
  if (!Number.isInteger(productId) || productId <= 0) return unavailable;

  const payload = await getPayload({ config });
  const [product, { docs }] = await Promise.all([
    payload.findByID({
      collection: "products",
      id: productId,
      depth: 0,
      select: { status: true, kind: true },
      disableErrors: true,
    }),
    payload.find({
      collection: "variants",
      where: { and: [{ product: { equals: productId } }, { active: { equals: true } }] },
      depth: 0,
      pagination: false,
    }),
  ]);
  // F-016: a packaging option is chosen for the whole order, never added as a product.
  if (!product || !isVisibleInStore(product.status, product.kind)) return unavailable;

  const selected: Combination = {};
  for (const attribute of ATTRIBUTES) {
    const value = formData.get(attribute);
    if (typeof value === "string" && value) selected[attribute] = value;
  }
  const match = variantFor(
    docs.map((doc) => ({ id: doc.id, sku: doc.sku, values: valuesOf(doc), available: 0 })),
    selected,
  );
  if (!match) return unavailable;

  // F-015 CA-3: a pack's units come from its components.
  const { available } = await availabilityOf(payload, [{ id: match.id, product: productId }]);
  const check = checkQuantity(formData.get("quantity"), available.get(match.id) ?? 0);
  if (!check.ok) {
    if (check.reason === "soldOut") return { ok: false, message: t("soldOut") };
    if (check.reason === "tooMany") {
      return { ok: false, message: t("tooMany", { count: check.available }) };
    }
    return { ok: false, message: t("invalid") };
  }
  // F-030: add the line to the cart and call `notifyCartChange` (F-020).
  return { ok: false, message: t("cartSoon") };
}

/** The same, for the form without JavaScript: the page reloads. */
export async function submitToCart(formData: FormData): Promise<void> {
  await addToCart(formData);
}
