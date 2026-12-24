import "server-only";

import { currentCustomer, saveAccountCart, SESSION_COOKIES } from "@/lib/auth/customer";
import config from "@payload-config";
import { cookies } from "next/headers";
import { getPayload, type Payload } from "payload";

import { serverEnv } from "@/env";
import {
  type Cart,
  CART_MAX_AGE,
  cartCount,
  cartKind,
  cartTotals,
  type CartTotals,
  type CatalogEntry,
  merchandise,
  parseCart,
  reconcile,
  type ReconciledLine,
  serializeCart,
} from "@/domain/cart/cart";
import {
  packagingAmount,
  type PackagingChoice,
  resolvePackaging,
} from "@/domain/packaging/packaging";
import { toRappen } from "@/domain/products/price";
import { responsiveImage, type ResponsiveImage } from "@/domain/products/images";
import { isVisibleInStore } from "@/domain/products/status";
import { canReserve } from "@/domain/orders/reservations";
import { expiryDay, zurichToday } from "@/domain/stock/lots";
import { ATTRIBUTES } from "@/domain/products/variant-options";
import { DEFAULT_OFFER_DISCOUNT, isValidOfferDiscount, offerPrice } from "@/domain/stock/offers";
import { countryName, HOME_COUNTRY } from "@/domain/shipping/countries";
import {
  type CountryChoice,
  quoteShipping,
  resolveCountry,
  type ShippingQuote,
} from "@/domain/shipping/shipping";
import type { Locale } from "@/i18n/locales";

import { CART_COUNT_COOKIE } from "./cart-count";
import { offerStock } from "./offers";
import { offeredPackaging, type PackagingOption } from "./packaging";
import { availabilityOf } from "./packs";
import { pricesFor } from "./promotions";
import {
  getShippingRules,
  readShippingRules,
  shippingCountries,
  type ShippingCountry,
} from "./shipping";

/** D-1: the guest cart. `httpOnly`: the browser only ever reads `cart_count`. */
export const CART_COOKIE = "cart";

const idOf = (value: unknown): number | null =>
  typeof value === "number"
    ? value
    : typeof value === "object" && value !== null && "id" in value
      ? Number(value.id)
      : null;

/** The cart in this request's cookie (an empty cart when there is none or it is broken). */
export async function readCart(): Promise<Cart> {
  return parseCart((await cookies()).get(CART_COOKIE)?.value);
}

/**
 * Writes the cart and the header's count (F-020 CA-8). Only from a Server Action. CA-8: both live
 * 30 days from this change.
 */
export async function writeCart(cart: Cart): Promise<number> {
  const jar = await cookies();
  const count = cartCount(cart);
  // `Secure` wherever the site is served over HTTPS; local runs use plain http://localhost.
  const secure = serverEnv().NEXT_PUBLIC_SITE_URL.startsWith("https:");
  const options = { path: "/", sameSite: "lax" as const, secure, maxAge: CART_MAX_AGE };
  if (cart.lines.length === 0 && cart.country === null && cart.packaging === null) {
    jar.delete({ name: CART_COOKIE, path: "/" });
  } else {
    jar.set(CART_COOKIE, serializeCart(cart), { ...options, httpOnly: true });
  }
  jar.set(CART_COUNT_COOKIE, String(count), { ...options, httpOnly: false });
  // F-007 D-9: a signed-in customer's cart is kept in the account too.
  if (SESSION_COOKIES.some((name) => jar.get(name))) {
    const customer = await currentCustomer();
    if (customer) await saveAccountCart(customer.id, cart);
  }
  return count;
}

/** What a cart line shows besides its numbers (CA-2). */
export interface LineDetails {
  name: string;
  /** "50 ml · Lavanda", or null for a product without attributes. */
  variant: string | null;
  /** The product's slug in this language, only while it is in the shop. */
  slug: string | null;
  image: (ResponsiveImage & { alt: string }) | null;
  /** CHF struck through and percent off (F-017 CA-5), as on the product page. */
  compareAt: number | null;
  discountPercent: number | null;
  /** The promotion behind the price, for the order line (F-032, F-033). */
  promotionId: number | null;
}

/** F-014 D-11, D-12: a variant's line of «Ofertas». */
export interface OfferDetails {
  /** CHF struck through and percent off: the offer's saving. */
  compareAt: number;
  discountPercent: number;
  /** `YYYY-MM-DD`: the earliest expiry of its lots on offer. */
  expiresAt: string;
}

export interface CartCatalog {
  entries: Map<number, CatalogEntry>;
  details: Map<number, LineDetails>;
  /** F-014 D-11: the variants' offer lines, only when they have units on offer. */
  offers: Map<number, CatalogEntry>;
  offerDetails: Map<number, OfferDetails>;
}

/**
 * Constitution IV: the cart's variants as they are now, without any cache. A fixed number of
 * queries whatever the number of lines: variants, products, stock (F-015) and prices (F-017).
 */
export async function readCartCatalog(
  payload: Payload,
  cart: Cart,
  locale: Locale,
): Promise<CartCatalog> {
  const entries = new Map<number, CatalogEntry>();
  const details = new Map<number, LineDetails>();
  const offers = new Map<number, CatalogEntry>();
  const offerDetails = new Map<number, OfferDetails>();
  const ids = [...new Set(cart.lines.map((line) => line.variantId))];
  if (ids.length === 0) return { entries, details, offers, offerDetails };
  const offerIds = [...new Set(cart.lines.filter((l) => l.offer).map((l) => l.variantId))];

  const { docs: variants } = await payload.find({
    collection: "variants",
    where: { id: { in: ids } },
    depth: 0,
    pagination: false,
  });
  const productIds = [...new Set(variants.map((variant) => idOf(variant.product)))].filter(
    (id): id is number => id !== null,
  );
  const [{ docs: products }, stock, prices, onOffer] = await Promise.all([
    payload.find({
      collection: "products",
      locale,
      where: { id: { in: productIds } },
      select: {
        name: true,
        slug: true,
        status: true,
        kind: true,
        options: true,
        gallery: true,
        offerDiscount: true,
        restockType: true,
        restockBy: true,
      },
      depth: 1,
      pagination: false,
    }),
    availabilityOf(payload, variants),
    pricesFor(payload, variants),
    offerStock(payload, offerIds),
  ]);

  const origin = serverEnv().NEXT_PUBLIC_SITE_URL;
  const today = zurichToday();
  for (const variant of variants) {
    const product = products.find((doc) => doc.id === idOf(variant.product));
    const price = prices.get(variant.id);
    if (!product || !price) continue;
    const sellable = Boolean(variant.active) && isVisibleInStore(product.status, product.kind);
    const available = stock.available.get(variant.id) ?? 0;
    const restockBy = expiryDay(product.restockBy);
    const reservable = canReserve(
      {
        status: product.status,
        kind: product.kind,
        restockType: product.restockType,
        active: Boolean(variant.active),
        available,
        restockBy,
      },
      today,
    );
    entries.set(variant.id, {
      sellable,
      available,
      // F-060 CA-1: only a sold-out variant with its latest date ahead has one.
      reserveUntil: reservable ? restockBy : null,
      price: toRappen(price.price),
      original: toRappen(price.original),
    });
    // F-014 D-11: the offer is the discount, never on top of a promotion.
    const offered = onOffer.get(variant.id);
    if (offered && product.kind !== "pack") {
      const discount = isValidOfferDiscount(product.offerDiscount)
        ? product.offerDiscount
        : DEFAULT_OFFER_DISCOUNT;
      offers.set(variant.id, {
        sellable,
        available: offered.units,
        price: toRappen(offerPrice(price.original, discount)),
        original: toRappen(price.original),
      });
      offerDetails.set(variant.id, {
        compareAt: price.original,
        discountPercent: discount,
        expiresAt: offered.expiresAt,
      });
    }

    const labels = ATTRIBUTES.flatMap((attribute) => {
      const code = variant[attribute];
      const option = product.options?.find((o) => o.attribute === attribute);
      const label = option?.values?.find((value) => value.code === code)?.label;
      return code && label ? [label] : [];
    });
    // The variant's own photo first (F-011 CA-5), then one of the whole product.
    const rows = product.gallery ?? [];
    const row =
      rows.find((r) => (r.variants ?? []).some((v) => idOf(v) === variant.id)) ??
      rows.find((r) => !r.variants?.length) ??
      rows[0];
    const media = row && typeof row.image === "object" ? row.image : null;
    const image = responsiveImage(media, origin);
    details.set(variant.id, {
      name: product.name,
      variant: labels.length ? labels.join(" · ") : null,
      slug: sellable ? (product.slug ?? null) : null,
      image: image && media ? { ...image, alt: media.alt ?? "" } : null,
      compareAt: price.compareAtPrice,
      discountPercent: price.discountPercent,
      promotionId: price.promotion?.id ?? null,
    });
  }
  return { entries, details, offers, offerDetails };
}

/** D-4: the cart corrected against the catalogue now (quantities clamped, prices seen). */
export async function reconcileCart(payload: Payload, cart: Cart, locale: Locale) {
  const catalog = await readCartCatalog(payload, cart, locale);
  return {
    ...reconcile(cart, catalog.entries, catalog.offers),
    details: catalog.details,
    offerDetails: catalog.offerDetails,
  };
}

export interface CartLineView extends ReconciledLine {
  details: LineDetails | null;
  /** F-014 D-12: set on a line of «Ofertas» that still has units on offer. */
  offerDetails: OfferDetails | null;
}

export interface CartView {
  lines: CartLineView[];
  totals: CartTotals;
  count: number;
  /** F-060 CA-6: the orders this cart becomes: one of either kind, or both. */
  kind: ReturnType<typeof cartKind>;
  /** D-4: the cookie needs the corrections shown (the island saves them on load). */
  stale: boolean;
  shipping: {
    countries: ShippingCountry[];
    /** The country the summary uses: the customer's, else Switzerland (D-5 of F-031). */
    country: string | null;
    countryName: string | null;
    choice: CountryChoice;
    quote: ShippingQuote | null;
  };
  /** The cookie corrected against the catalogue (D-4), for the actions that save it. */
  corrected: Cart;
  packaging: {
    options: PackagingOption[];
    choice: PackagingChoice<PackagingOption>;
  };
}

/**
 * The cart page (CA-2…CA-6): everything read again, in parallel and without cache, except the
 * shipping rules (cached until the panel saves them, F-031). `fresh` reads those from the database
 * too: the checkout prices with what is saved right now (F-032 CA-1).
 */
export async function cartView(locale: Locale, options?: { fresh?: boolean }): Promise<CartView> {
  const cart = await readCart();
  const payload = await getPayload({ config });
  const [reconciled, rules, countries, offered] = await Promise.all([
    reconcileCart(payload, cart, locale),
    options?.fresh ? readShippingRules(payload) : getShippingRules(),
    shippingCountries(locale),
    offeredPackaging(payload, locale),
  ]);

  const lines = reconciled.lines.map((line) => ({
    ...line,
    details: reconciled.details.get(line.variantId) ?? null,
    offerDetails: line.offer ? (reconciled.offerDetails.get(line.variantId) ?? null) : null,
  }));
  const goods = merchandise(lines);

  const choice = resolveCountry(cart.country, rules);
  const fallback = countries.some((c) => c.code === HOME_COUNTRY) ? HOME_COUNTRY : null;
  const country = choice.kind === "ok" ? choice.country : fallback;
  const quote =
    country === null ? null : quoteShipping(country, goods.subtotal - goods.discounts, rules);

  const packaging = resolvePackaging(offered.options, cart.packaging);
  const totals = cartTotals(
    goods,
    packagingAmount(packaging),
    quote?.kind === "quote" ? quote.charged : null,
  );
  const stale = reconciled.changed || choice.kind === "removed" || packaging.kind === "removed";

  return {
    lines,
    totals,
    kind: cartKind(lines),
    count: cartCount(reconciled.cart),
    stale,
    shipping: {
      countries,
      country,
      countryName: country && countryName(country, locale),
      choice,
      quote,
    },
    packaging: { options: offered.options, choice: packaging },
    corrected: reconciled.cart,
  };
}
