"use server";

import config from "@payload-config";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getPayload } from "payload";

import {
  addLine,
  type Cart,
  type CartChange,
  EMPTY_CART,
  type LinePool,
  MAX_QUANTITY,
  removeLine,
  setCountry,
  setPackaging,
  setQuantity,
} from "@/domain/cart/cart";
import { resolvePackaging } from "@/domain/packaging/packaging";
import { checkQuantity, variantFor } from "@/domain/products/product-page";
import { toRappen } from "@/domain/products/price";
import { isVisibleInStore } from "@/domain/products/status";
import { ATTRIBUTES, type Combination, valuesOf } from "@/domain/products/variant-options";
import { countryName } from "@/domain/shipping/countries";
import { resolveCountry } from "@/domain/shipping/shipping";
import { defaultLocale, isLocale, type Locale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { currentCustomer } from "@/lib/auth/customer";
import { readCart, readCartCatalog, reconcileCart, writeCart } from "@/lib/cart";
import { offerStock } from "@/lib/offers";
import { offeredPackaging } from "@/lib/packaging";
import { availabilityOf } from "@/lib/packs";
import { pricesFor } from "@/lib/promotions";
import { getShippingRules } from "@/lib/shipping";

export interface CartResult {
  ok: boolean;
  /** Said in the page's live region (CA-9, CA-10). */
  message: string;
  /** Units in the cart after the action, for the header (F-020 CA-8). */
  count?: number;
  /** F-060 CA-4: where to sign in first; it comes back to the product with its variant chosen. */
  signIn?: string;
}

function localeOf(formData: FormData): Locale {
  const raw = formData.get("locale");
  return typeof raw === "string" && isLocale(raw) ? raw : defaultLocale;
}

const positiveId = (value: FormDataEntryValue | null): number | null => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

/** A refused change, said in the customer's words. */
async function refusal(locale: Locale, change: Exclude<CartChange, { ok: true }>) {
  const t = await getTranslations({ locale, namespace: "Cart" });
  if (change.reason === "full") return { ok: false, message: t("full") };
  if (change.reason === "missing") return { ok: false, message: t("error") };
  if (change.reason === "soldOut") return { ok: false, message: t("soldOut") };
  if (change.available === 0) return { ok: false, message: t("allInCart") };
  return { ok: false, message: t("tooMany", { count: change.available }) };
}

/**
 * «Añadir al carrito» (F-022 CA-5, F-030 CA-10). Checks the chosen variant and quantity on the
 * server, from the attribute values sent (so it works without JavaScript), then adds the line at
 * today's price. The stock counts what is already in the cart (CA-3); nothing is reserved (CA-7).
 */
export async function addToCart(formData: FormData): Promise<CartResult> {
  const locale = localeOf(formData);
  const t = await getTranslations({ locale, namespace: "Product" });
  const productId = positiveId(formData.get("product"));
  const unavailable = { ok: false, message: t("unavailable") };
  if (productId === null) return unavailable;

  const payload = await getPayload({ config });
  const [product, { docs }] = await Promise.all([
    payload.findByID({
      collection: "products",
      id: productId,
      locale,
      depth: 0,
      select: { status: true, kind: true, slug: true },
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
  const doc = match && docs.find((d) => d.id === match.id);
  if (!match || !doc) return unavailable;

  // F-015 CA-3: a pack's units come from its components.
  const [{ available }, prices] = await Promise.all([
    availabilityOf(payload, [{ id: match.id, product: productId }]),
    pricesFor(payload, [doc]),
  ]);
  const units = available.get(match.id) ?? 0;
  // F-060: «Reservar». With stock again, it is an ordinary purchase.
  if (formData.get("reserve") === "1" && units <= 0) {
    return addReservation(locale, match.id, formData.get("quantity"), {
      slug: product.slug,
      sku: match.sku,
    });
  }
  const check = checkQuantity(formData.get("quantity"), units);
  if (!check.ok) {
    if (check.reason === "soldOut") return { ok: false, message: t("soldOut") };
    if (check.reason === "tooMany") {
      return { ok: false, message: t("tooMany", { count: check.available }) };
    }
    return { ok: false, message: t("invalid") };
  }
  const price = prices.get(match.id);
  if (!price) return unavailable;

  const change = addLine(await readCart(), match.id, check.quantity, toRappen(price.price), units);
  if (!change.ok) return refusal(locale, change);
  const count = await writeCart(change.cart);
  const c = await getTranslations({ locale, namespace: "Cart" });
  return { ok: true, message: c("added"), count };
}

/**
 * «Reservar» (F-060 CA-1, CA-3, CA-4): needs a signed-in customer, and accounts have a verified
 * email. No limit but the cart's own. The server decides whether it can be reserved.
 */
async function addReservation(
  locale: Locale,
  variantId: number,
  rawQuantity: FormDataEntryValue | null,
  page: { slug: string | null | undefined; sku: string },
): Promise<CartResult> {
  const t = await getTranslations({ locale, namespace: "Product" });
  const probe = addLine(EMPTY_CART, variantId, 1, 0, MAX_QUANTITY, "reserve");
  if (!probe.ok) return { ok: false, message: t("unavailable") };
  const payload = await getPayload({ config });
  const entry = (await readCartCatalog(payload, probe.cart, locale)).entries.get(variantId);
  if (!entry?.reserveUntil) return { ok: false, message: t("notReservable") };

  if (!(await currentCustomer())) {
    const back = page.slug
      ? `${getPathname({ locale, href: { pathname: "/products/[slug]", params: { slug: page.slug } } })}?v=${encodeURIComponent(page.sku)}`
      : getPathname({ locale, href: "/cart" });
    const account = getPathname({ locale, href: "/account" });
    return {
      ok: false,
      message: t("reserveAccount"),
      signIn: `${account}?reserve=1&next=${encodeURIComponent(back)}`,
    };
  }

  const check = checkQuantity(rawQuantity, MAX_QUANTITY);
  const c = await getTranslations({ locale, namespace: "Cart" });
  if (!check.ok) {
    return {
      ok: false,
      message:
        check.reason === "tooMany" ? c("maxQuantity", { count: MAX_QUANTITY }) : t("invalid"),
    };
  }
  const change = addLine(
    await readCart(),
    variantId,
    check.quantity,
    entry.price,
    MAX_QUANTITY,
    "reserve",
  );
  if (!change.ok) {
    if (change.reason === "tooMany") {
      return { ok: false, message: c("maxQuantity", { count: MAX_QUANTITY }) };
    }
    return refusal(locale, change);
  }
  return { ok: true, message: t("reserved"), count: await writeCart(change.cart) };
}

/** The same, for the form without JavaScript: on success the customer lands on the cart. */
export async function submitToCart(formData: FormData): Promise<void> {
  const result = await addToCart(formData);
  if (result.signIn) redirect(result.signIn);
  if (result.ok) {
    const locale = localeOf(formData);
    redirect(`/${locale}${routing.pathnames["/cart"][locale]}`);
  }
}

/**
 * F-014 D-14: «Añadir al carrito» on «Ofertas». One unit of the variant's lots on offer, at the
 * offer price read now; the stock counts what the offer line already holds.
 */
export async function addOfferToCart(formData: FormData): Promise<CartResult> {
  const locale = localeOf(formData);
  const t = await getTranslations({ locale, namespace: "Product" });
  const variantId = positiveId(formData.get("variant"));
  const unavailable = { ok: false, message: t("unavailable") };
  if (variantId === null) return unavailable;

  const payload = await getPayload({ config });
  const probe = addLine(EMPTY_CART, variantId, 1, 0, 1, "offer");
  if (!probe.ok) return unavailable;
  const { offers } = await readCartCatalog(payload, probe.cart, locale);
  const entry = offers.get(variantId);
  if (!entry?.sellable) return unavailable;

  const change = addLine(await readCart(), variantId, 1, entry.price, entry.available, "offer");
  if (!change.ok) return refusal(locale, change);
  const count = await writeCart(change.cart);
  const c = await getTranslations({ locale, namespace: "Cart" });
  return { ok: true, message: c("added"), count };
}

/** «Ofertas» is a plain form: on success the customer lands on the cart. */
export async function submitOfferToCart(formData: FormData): Promise<void> {
  const result = await addOfferToCart(formData);
  if (result.ok) {
    const locale = localeOf(formData);
    redirect(`/${locale}${routing.pathnames["/cart"][locale]}`);
  }
}

/**
 * A line's variant, its product's name and its stock now (constitution IV); for a line of
 * «Ofertas», the units on offer (F-014 D-11); for a reservation, the technical limit while it can
 * be made (F-060 CA-3).
 */
async function lineStock(variantId: number, locale: Locale, pool: LinePool) {
  const payload = await getPayload({ config });
  if (pool === "reserve") {
    const line = { variantId, quantity: 1, seenPrice: 0, reserve: true };
    const read = await readCartCatalog(payload, { ...EMPTY_CART, lines: [line] }, locale);
    return {
      available: read.entries.get(variantId)?.reserveUntil ? MAX_QUANTITY : 0,
      name: read.details.get(variantId)?.name ?? "",
    };
  }
  const variant = await payload.findByID({
    collection: "variants",
    id: variantId,
    depth: 0,
    disableErrors: true,
  });
  if (!variant) return null;
  const available =
    pool === "offer"
      ? new Map([...(await offerStock(payload, [variantId]))].map(([id, s]) => [id, s.units]))
      : (await availabilityOf(payload, [variant])).available;
  const productId = typeof variant.product === "number" ? variant.product : variant.product.id;
  const product = await payload.findByID({
    collection: "products",
    id: productId,
    locale,
    depth: 0,
    select: { name: true },
    disableErrors: true,
  });
  return { available: available.get(variantId) ?? 0, name: product?.name ?? "" };
}

async function save(cart: Cart, message: string): Promise<CartResult> {
  return { ok: true, message, count: await writeCart(cart) };
}

/**
 * The cart page's forms (CA-2, CA-4, F-016 CA-2), one action for all of them: the submit button
 * says what to do (`intent`). Every value is checked again on the server.
 */
export async function changeCart(formData: FormData): Promise<CartResult> {
  const locale = localeOf(formData);
  const t = await getTranslations({ locale, namespace: "Cart" });
  const intent = formData.get("intent");
  let cart = await readCart();

  if (intent === "update" || intent === "remove") {
    const variantId = positiveId(formData.get("variant"));
    if (variantId === null) return { ok: false, message: t("error") };
    const pool: LinePool =
      formData.get("offer") === "1"
        ? "offer"
        : formData.get("reserve") === "1"
          ? "reserve"
          : "normal";
    // F-060 D-2: the page shows a reservation whose stock came back as a normal line. Without
    // JavaScript nothing saved that yet.
    if (cart.lines.some((line) => line.reserve)) {
      cart = (await reconcileCart(await getPayload({ config }), cart, locale)).cart;
    }
    const stock = await lineStock(variantId, locale, pool);
    if (intent === "remove") {
      return save(removeLine(cart, variantId, pool), t("removed", { name: stock?.name ?? "" }));
    }
    const field = formData.get("quantity");
    const raw = typeof field === "string" ? field.trim() : "";
    const quantity = /^\d+$/.test(raw) ? Number(raw) : null;
    if (quantity === null) return { ok: false, message: t("error") };
    if (quantity > MAX_QUANTITY) {
      return { ok: false, message: t("maxQuantity", { count: MAX_QUANTITY }) };
    }
    const change = setQuantity(cart, variantId, quantity, stock?.available ?? 0, pool);
    if (!change.ok) return refusal(locale, change);
    const name = stock?.name ?? "";
    return save(
      change.cart,
      quantity === 0 ? t("removed", { name }) : t("updated", { name, count: quantity }),
    );
  }

  if (intent === "country") {
    const choice = resolveCountry(formData.get("country"), await getShippingRules());
    if (choice.kind !== "ok") return { ok: false, message: t("countryRemoved") };
    return save(
      setCountry(cart, choice.country),
      t("countrySet", { country: countryName(choice.country, locale) }),
    );
  }

  if (intent === "packaging") {
    const raw = formData.get("packaging");
    if (raw === "none") return save(setPackaging(cart, null), t("packagingNone"));
    const payload = await getPayload({ config });
    const { options } = await offeredPackaging(payload, locale);
    const choice = resolvePackaging(options, positiveId(raw));
    if (choice.kind !== "chosen") return { ok: false, message: t("packagingRemoved") };
    return save(
      setPackaging(cart, choice.option.variantId),
      t("packagingSet", { name: choice.option.name }),
    );
  }

  return { ok: false, message: t("error") };
}

/** Without JavaScript: the page shows the new cart after the post. */
export async function submitCart(formData: FormData): Promise<void> {
  await changeCart(formData);
}

/**
 * D-4: saves the corrections the cart page showed (quantities clamped to the stock, prices seen
 * up to date, a country or packaging no longer offered dropped). The island calls it on load.
 */
export async function acknowledgeCart(rawLocale: string): Promise<CartResult> {
  const locale = isLocale(rawLocale) ? rawLocale : defaultLocale;
  const payload = await getPayload({ config });
  const cart = await readCart();
  const [reconciled, rules, { options }] = await Promise.all([
    reconcileCart(payload, cart, locale),
    getShippingRules(),
    offeredPackaging(payload, locale),
  ]);
  let fixed = reconciled.cart;
  if (resolveCountry(cart.country, rules).kind === "removed") fixed = setCountry(fixed, null);
  if (resolvePackaging(options, cart.packaging).kind === "removed") {
    fixed = setPackaging(fixed, null);
  }
  return { ok: true, message: "", count: await writeCart(fixed) };
}
