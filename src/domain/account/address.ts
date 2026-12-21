import { normalizeCountry } from "@/domain/shipping/countries";

/**
 * F-034 CA-2: the customer's saved addresses, free of I/O. What a posted address form holds,
 * what is wrong with it, and which address is the default once one is added or removed.
 */

export const ADDRESS_FIELDS = [
  "name",
  "company",
  "line1",
  "line2",
  "postalCode",
  "city",
  "country",
  "phone",
] as const;
export type AddressField = (typeof ADDRESS_FIELDS)[number];
export type AddressError = "required" | "invalid" | "tooLong";

/** Generous for any real address; the server refuses longer text. */
export const ADDRESS_MAX: Record<AddressField, number> = {
  name: 100,
  company: 100,
  line1: 200,
  line2: 200,
  postalCode: 20,
  city: 100,
  country: 2,
  phone: 40,
};

const OPTIONAL: ReadonlySet<AddressField> = new Set(["company", "line2", "phone"]);

/** Enough addresses for anyone; keeps one account from growing the table without end. */
export const MAX_ADDRESSES = 10;

export interface Address {
  name: string;
  company: string | null;
  line1: string;
  line2: string | null;
  postalCode: string;
  city: string;
  /** ISO 3166-1 alpha-2, upper case. */
  country: string;
  phone: string | null;
}

export type AddressCheck =
  { ok: true; value: Address } | { ok: false; errors: Partial<Record<AddressField, AddressError>> };

/** Digits, spaces, dashes, dots, brackets and one leading plus. */
const PHONE = /^\+?[0-9 ()./-]{4,}$/;

/** Reads the posted fields; never trusts what the browser already checked. */
export function checkAddress(raw: (field: AddressField) => unknown): AddressCheck {
  const values = Object.fromEntries(
    ADDRESS_FIELDS.map((field) => {
      const value = raw(field);
      return [field, typeof value === "string" ? value.trim().replace(/\s+/g, " ") : ""];
    }),
  ) as Record<AddressField, string>;
  const errors: Partial<Record<AddressField, AddressError>> = {};
  for (const field of ADDRESS_FIELDS) {
    const value = values[field];
    if (!value) {
      if (!OPTIONAL.has(field)) errors[field] = "required";
    } else if (field !== "country" && value.length > ADDRESS_MAX[field]) {
      errors[field] = "tooLong";
    }
  }
  const country = normalizeCountry(values.country);
  if (!errors.country && !country) errors.country = "invalid";
  if (!errors.phone && values.phone && !PHONE.test(values.phone)) errors.phone = "invalid";

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name: values.name,
      company: values.company || null,
      line1: values.line1,
      line2: values.line2 || null,
      postalCode: values.postalCode,
      city: values.city,
      country: country as string,
      phone: values.phone || null,
    },
  };
}

/**
 * CA-2: the first address of an account is its default, whatever the form said. Afterwards the
 * box decides.
 */
export function isNewDefault(existing: number, asked: boolean): boolean {
  return existing === 0 || asked;
}

/**
 * CA-2: when the default address is deleted, the newest of the others takes its place, so an
 * account with addresses always has one default. `null` when none is left or none is needed.
 */
export function nextDefault(
  remaining: readonly { id: number; isDefault: boolean; createdAt: Date }[],
): number | null {
  if (remaining.length === 0 || remaining.some((address) => address.isDefault)) return null;
  return [...remaining].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id,
  )[0]!.id;
}

/** CA-2: the lines an address is shown as, in the order a postal label uses. */
export function addressLines(address: Address, countryName: string): string[] {
  return [
    address.name,
    address.company,
    address.line1,
    address.line2,
    `${address.postalCode} ${address.city}`,
    countryName,
    address.phone,
  ].filter((line): line is string => Boolean(line));
}
