/**
 * Countries for shipping rules (F-031). Codes are ISO 3166-1 alpha-2 data, not visible texts; the
 * names come from the runtime's ICU data in the shopper's language (constitution III).
 */

/** Every ISO 3166-1 alpha-2 code. */
export const COUNTRY_CODES: readonly string[] = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ " +
  "BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ " +
  "DE DJ DK DM DO DZ " +
  "EC EE EG EH ER ES ET " +
  "FI FJ FK FM FO FR " +
  "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY " +
  "HK HM HN HR HT HU " +
  "ID IE IL IM IN IO IQ IR IS IT " +
  "JE JM JO JP " +
  "KE KG KH KI KM KN KP KR KW KY KZ " +
  "LA LB LC LI LK LR LS LT LU LV LY " +
  "MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ " +
  "NA NC NE NF NG NI NL NO NP NR NU NZ " +
  "OM " +
  "PA PE PF PG PH PK PL PM PN PR PS PT PW PY " +
  "QA " +
  "RE RO RS RU RW " +
  "SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ " +
  "TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ " +
  "UA UG UM US UY UZ " +
  "VA VC VE VG VI VN VU " +
  "WF WS " +
  "YE YT " +
  "ZA ZM ZW"
).split(" ");

const KNOWN = new Set(COUNTRY_CODES);

/** CA-7: the shop's own country; it always has a zone and can never be blocked (TWINT). */
export const HOME_COUNTRY = "CH";

export function isCountryCode(value: unknown): value is string {
  return typeof value === "string" && KNOWN.has(value);
}

/** Upper-cased, trimmed code, or `null` when it is not an ISO 3166-1 alpha-2 code. */
export function normalizeCountry(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return isCountryCode(code) ? code : null;
}

const names = new Map<string, Intl.DisplayNames>();

/** The country's name in `locale` («Schweiz», «Suiza», «Switzerland»). */
export function countryName(code: string, locale: string): string {
  let display = names.get(locale);
  if (!display) {
    display = new Intl.DisplayNames([locale], { type: "region", fallback: "none" });
    names.set(locale, display);
  }
  return display.of(code) ?? code;
}

/** D-5: Switzerland first, then by name in the shopper's language. */
export function sortCountries(codes: readonly string[], locale: string): string[] {
  const collator = new Intl.Collator(locale);
  return [...codes].sort((a, b) => {
    if (a === HOME_COUNTRY || b === HOME_COUNTRY) return a === HOME_COUNTRY ? -1 : 1;
    return collator.compare(countryName(a, locale), countryName(b, locale));
  });
}
