import { describe, expect, it } from "vitest";

import {
  COUNTRY_CODES,
  countryName,
  HOME_COUNTRY,
  isCountryCode,
  normalizeCountry,
  sortCountries,
} from "./countries";

describe("country codes", () => {
  it("CA-2: every ISO 3166-1 alpha-2 code, once", () => {
    expect(COUNTRY_CODES).toHaveLength(249);
    expect(new Set(COUNTRY_CODES).size).toBe(249);
    for (const code of COUNTRY_CODES) expect(countryName(code, "en")).not.toBe(code);
  });

  it("CA-2: knows real codes only", () => {
    expect(isCountryCode("CH")).toBe(true);
    expect(isCountryCode("XX")).toBe(false);
    expect(isCountryCode("ch")).toBe(false);
    expect(isCountryCode(41)).toBe(false);
  });

  it("CA-2: normalizes what the panel or the cart sends", () => {
    expect(normalizeCountry(" de ")).toBe("DE");
    expect(normalizeCountry("XX")).toBeNull();
    expect(normalizeCountry(null)).toBeNull();
  });
});

describe("country names", () => {
  it("names countries in the shopper's language", () => {
    expect(countryName(HOME_COUNTRY, "es")).toBe("Suiza");
    expect(countryName(HOME_COUNTRY, "de")).toBe("Schweiz");
    expect(countryName(HOME_COUNTRY, "en")).toBe("Switzerland");
    // Cached formatter, same answer.
    expect(countryName("DE", "de")).toBe("Deutschland");
    // A code the runtime does not know is shown as is.
    expect(countryName("QZ", "es")).toBe("QZ");
  });

  it("D-5: Switzerland first, then alphabetical in the active language", () => {
    expect(sortCountries(["DE", "AT", "CH", "FR"], "es")).toEqual(["CH", "DE", "AT", "FR"]);
    expect(sortCountries(["FR", "CH", "DE", "AT"], "de")).toEqual(["CH", "DE", "FR", "AT"]);
    expect(sortCountries(["DE", "AT"], "en")).toEqual(["AT", "DE"]);
  });
});
