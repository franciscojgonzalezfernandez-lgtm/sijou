/**
 * Shipping rules (F-031): zones with a flat rate, free-shipping thresholds and blocked countries.
 * The cart (F-030), the checkout (F-032), reservations (F-060) and exchanges (F-044) price shipping
 * with `quoteShipping`, always on the server (constitution IV). Amounts are integer Rappen.
 */

import { isValidAmount } from "@/domain/settings/settings";
import { toRappen } from "@/domain/products/price";

import { countryName, HOME_COUNTRY, normalizeCountry } from "./countries";

/** The `shipping` global as Payload stores it: every field may be missing or null. */
export interface RawShipping {
  zones?:
    | {
        name?: string | null;
        countries?: (string | null)[] | null;
        rate?: number | null;
        freeShippingThreshold?: number | null;
      }[]
    | null;
  freeShippingThreshold?: number | null;
  blockedCountries?: (string | null)[] | null;
}

export interface ShippingZone {
  name: string;
  countries: readonly string[];
  /** CA-2: flat rate, Rappen. */
  rate: number;
  /** CA-3: the zone's own threshold, Rappen; `null` = use the general one (D-4). */
  threshold: number | null;
}

export interface ShippingRules {
  zones: readonly ShippingZone[];
  /** CA-3: general threshold, Rappen; `null` = no free shipping. */
  threshold: number | null;
  /** CA-4, D-7: never shipped to, even when in a zone. Never contains Switzerland (CA-7). */
  blocked: ReadonlySet<string>;
}

export type ShippingQuote =
  /** CA-4: blocked, or in no zone: not offered and no orders. */
  | { kind: "unavailable" }
  | {
      kind: "quote";
      zone: string;
      /** What shipping costs: the zone's flat rate. */
      rate: number;
      /** What the customer pays: 0 when free or paid by the shop. */
      charged: number;
      /** The threshold that applies, or `null` when there is none. */
      threshold: number | null;
      /** What is left to reach free shipping, or `null` when already free or no threshold. */
      remaining: number | null;
    };

export type CountryChoice =
  | { kind: "none" }
  | { kind: "ok"; country: string }
  /** Edge case: the cart's country was blocked or left every zone; the cart asks for another. */
  | { kind: "removed" };

function text(value: string | null | undefined): string {
  return value?.trim() ?? "";
}

function codes(values: (string | null)[] | null | undefined): string[] {
  const unique = new Set<string>();
  for (const value of values ?? []) {
    const code = normalizeCountry(value);
    if (code) unique.add(code);
  }
  return [...unique];
}

function amount(value: number | null | undefined): number | null {
  return isValidAmount(value) ? toRappen(value) : null;
}

/**
 * Typed rules for the shop. Broken data never makes the shop fail (the panel refuses to save it):
 * a zone without a valid rate is dropped, unknown codes are ignored, a country in two zones stays
 * in the first, and Switzerland is never blocked.
 */
export function resolveShippingRules(raw: RawShipping | null | undefined): ShippingRules {
  const taken = new Set<string>();
  const zones: ShippingZone[] = [];
  for (const zone of raw?.zones ?? []) {
    const rate = amount(zone.rate);
    if (rate === null) continue;
    const countries = codes(zone.countries).filter((code) => !taken.has(code));
    for (const code of countries) taken.add(code);
    zones.push({
      name: text(zone.name),
      countries,
      rate,
      threshold: amount(zone.freeShippingThreshold),
    });
  }
  const blocked = new Set(codes(raw?.blockedCountries).filter((code) => code !== HOME_COUNTRY));
  return { zones, threshold: amount(raw?.freeShippingThreshold), blocked };
}

/** CA-4, D-7: the country's zone, or `null` when it is blocked or in no zone. */
export function zoneOf(country: string, rules: ShippingRules): ShippingZone | null {
  if (rules.blocked.has(country)) return null;
  return rules.zones.find((zone) => zone.countries.includes(country)) ?? null;
}

/** CA-4: the countries the shop ships to (the cart's selector, Stripe's allowed countries). */
export function shippableCountries(rules: ShippingRules): string[] {
  return rules.zones.flatMap((zone) => zone.countries).filter((code) => !rules.blocked.has(code));
}

/**
 * CA-2, CA-3, CA-8: shipping for `country` and a products subtotal in Rappen (after discounts,
 * without packaging or shipping, D-3). Free from the threshold on, inclusive (D-3). `paidBy:
 * "store"` (CA-5 reservations, CA-6 exchanges) charges nothing and keeps the rate as the shop's cost.
 */
export function quoteShipping(
  country: string,
  subtotal: number,
  rules: ShippingRules,
  { paidBy = "customer" }: { paidBy?: "customer" | "store" } = {},
): ShippingQuote {
  const zone = zoneOf(country, rules);
  if (!zone) return { kind: "unavailable" };
  const threshold = zone.threshold ?? rules.threshold;
  const free =
    paidBy === "store" || zone.rate === 0 || (threshold !== null && subtotal >= threshold);
  return {
    kind: "quote",
    zone: zone.name,
    rate: zone.rate,
    charged: free ? 0 : zone.rate,
    threshold,
    remaining: free || threshold === null ? null : threshold - subtotal,
  };
}

/** The cart's country, checked against the rules on every read (edge case: blocked later). */
export function resolveCountry(chosen: unknown, rules: ShippingRules): CountryChoice {
  if (chosen === null || chosen === undefined || chosen === "") return { kind: "none" };
  const country = normalizeCountry(chosen);
  return country && zoneOf(country, rules) ? { kind: "ok", country } : { kind: "removed" };
}

/** A problem that stops the panel from saving, with the field it belongs to. */
export interface ShippingProblem {
  path: "zones" | "blockedCountries";
  message: string;
}

const es = (code: string) => countryName(code, "es");

/** CA-2, CA-4, CA-7: what is wrong with the rules before saving them (Spanish: the panel's language). */
export function shippingRulesErrors(raw: RawShipping | null | undefined): ShippingProblem[] {
  const problems: ShippingProblem[] = [];
  const zones = raw?.zones ?? [];
  const owner = new Map<string, string>();
  const names = new Set<string>();

  for (const [index, zone] of zones.entries()) {
    const name = text(zone.name) || `Zona ${index + 1}`;
    const key = name.toLocaleLowerCase("es");
    if (names.has(key)) problems.push({ path: "zones", message: `Hay dos zonas «${name}».` });
    names.add(key);

    const values = (zone.countries ?? []).filter((value) => text(value) !== "");
    if (values.length === 0) {
      problems.push({ path: "zones", message: `La zona «${name}» no tiene países.` });
    }
    for (const value of values) {
      const code = normalizeCountry(value);
      if (!code) {
        problems.push({ path: "zones", message: `«${String(value)}» no es un código de país.` });
        continue;
      }
      const other = owner.get(code);
      if (other === undefined) owner.set(code, name);
      else if (other !== name) {
        problems.push({
          path: "zones",
          message: `${es(code)} está en dos zonas: ${other} y ${name}.`,
        });
      }
    }
    if (!isValidAmount(zone.rate)) {
      problems.push({
        path: "zones",
        message: `La tarifa de «${name}» tiene que ser un importe en CHF, 0 o mayor.`,
      });
    }
  }

  if (!owner.has(HOME_COUNTRY)) {
    problems.push({
      path: "zones",
      message: "Suiza tiene que estar en una zona: es necesaria para TWINT.",
    });
  }
  for (const value of raw?.blockedCountries ?? []) {
    if (normalizeCountry(value) === HOME_COUNTRY) {
      problems.push({
        path: "blockedCountries",
        message: "Suiza no se puede bloquear: es necesaria para TWINT.",
      });
    } else if (text(value) !== "" && !normalizeCountry(value)) {
      problems.push({
        path: "blockedCountries",
        message: `«${String(value)}» no es un código de país.`,
      });
    }
  }
  return problems;
}
