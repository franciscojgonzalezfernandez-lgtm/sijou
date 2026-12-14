import "server-only";

import config from "@payload-config";
import { cacheLife, cacheTag } from "next/cache";
import { getPayload, type Payload } from "payload";

import { countryName, sortCountries } from "@/domain/shipping/countries";
import {
  quoteShipping,
  resolveShippingRules,
  shippableCountries,
  type ShippingQuote,
  type ShippingRules,
} from "@/domain/shipping/shipping";
import { SHIPPING_TAG } from "@/globals/Shipping";

/**
 * Shipping rules straight from the database, without cache: for the checkout session and the
 * order webhook (F-032, F-033), which must price with what is saved right now.
 */
export async function readShippingRules(payload: Payload): Promise<ShippingRules> {
  const raw = await payload.findGlobal({ slug: "shipping", depth: 0, overrideAccess: true });
  return resolveShippingRules(raw);
}

/** F-031: the rules, cached until the panel saves them. */
export async function getShippingRules(): Promise<ShippingRules> {
  "use cache";
  cacheTag(SHIPPING_TAG);
  cacheLife("max");
  return readShippingRules(await getPayload({ config }));
}

export interface ShippingCountry {
  code: string;
  name: string;
}

/** CA-4, D-5: the countries the cart offers (F-030), Switzerland first, named in `locale`. */
export async function shippingCountries(locale: string): Promise<ShippingCountry[]> {
  const rules = await getShippingRules();
  return sortCountries(shippableCountries(rules), locale).map((code) => ({
    code,
    name: countryName(code, locale),
  }));
}

/** CA-2, CA-3: shipping for the cart's summary (F-030) and the checkout check (F-032 CA-1). */
export async function quoteFor(
  country: string,
  subtotal: number,
  options?: { paidBy?: "customer" | "store" },
): Promise<ShippingQuote> {
  return quoteShipping(country, subtotal, await getShippingRules(), options);
}
