/**
 * F-005 CA-2: nothing personal leaves for Sentry. Every event goes through `scrubEvent` in
 * `beforeSend`, on the server and in the browser, on top of `sendDefaultPii: false`.
 *
 * Pure and SDK-agnostic: it walks any JSON-like value and returns a scrubbed copy, never mutating
 * the input. Three passes:
 * - keys that name personal data (address, phone, first name…) lose their value;
 * - request parts that carry cookies, bodies or query strings are dropped;
 * - every string has emails, phone numbers and tokens replaced.
 */

export const REDACTED = "[redacted]";
export const EMAIL = "[email]";
export const PHONE = "[phone]";
export const TOKEN = "[token]";
export const CIRCULAR = "[circular]";
export const TRUNCATED = "[truncated]";

/** Deeper than any real event: a guard against huge or self-referencing `extra` data. */
export const MAX_DEPTH = 12;

/**
 * Keys (compared lower-case, without `_` and `-`) whose value is always personal data. Plain
 * `name` is not here: Sentry uses it for the SDK, the runtime, the browser and the OS.
 */
const PERSONAL_KEYS = new Set([
  "email",
  "emailaddress",
  "phone",
  "phonenumber",
  "mobile",
  "address",
  "addressline1",
  "addressline2",
  "line1",
  "line2",
  "street",
  "streetaddress",
  "postalcode",
  "postcode",
  "zip",
  "zipcode",
  "firstname",
  "lastname",
  "fullname",
  "givenname",
  "familyname",
  "customername",
  "recipient",
  "billingaddress",
  "shippingaddress",
  "password",
  "secret",
  "token",
  "accesstoken",
  "refreshtoken",
  "apikey",
  "authorization",
  "cookie",
  "cookies",
  "setcookie",
  "ipaddress",
]);

/** Request headers worth keeping; every other header (cookies, auth, IPs) is dropped. */
const SAFE_HEADERS = new Set(["accept-language", "content-type", "user-agent", "referer"]);

// Emails: local@domain.tld. Phones: international (+41 79 123 45 67) or Swiss national
// (079 123 45 67). Tokens: Bearer values, Stripe keys and webhook secrets, JWTs (Payload sessions),
// the Payload session cookie and the secret of a «Mis pedidos» link (F-041).
const EMAIL_PATTERN = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const PHONE_PATTERN =
  /(?:\+\d{1,3}[\s.-]?\(?\d{1,4}\)?(?:[\s.-]?\d{2,4}){2,4})|\b0\d{2}[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}\b/g;
const TOKEN_PATTERNS = [
  /\bBearer\s+[\w.~+/-]+=*/gi,
  /\b(?:sk|rk|pk)_(?:live|test)_\w+/g,
  /\bwhsec_\w+/g,
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+/g,
  /\bpayload-token=[^;\s]+/g,
  // The secret of a link (F-041 «Mis pedidos», F-042 a payment, F-061 a reservation), wherever its
  // URL shows up.
  /(?<=\/(?:mis-pedidos|my-orders|meine-bestellungen|pagar|pay|bezahlen|reserva|reservation|reservierung)\/)[\w-]{32,}/g,
];

/** Replaces emails, tokens and phone numbers inside a string. */
export function scrubString(value: string): string {
  let result = value;
  for (const pattern of TOKEN_PATTERNS) result = result.replace(pattern, TOKEN);
  return result.replace(EMAIL_PATTERN, EMAIL).replace(PHONE_PATTERN, PHONE);
}

/** Drops the query string and the fragment: they can hold search terms, tokens or emails. */
export function stripQuery(url: string): string {
  return url.split(/[?#]/, 1)[0]!;
}

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[_-]/g, "");
}

type Json = unknown;

function scrubValue(value: Json, depth: number, seen: WeakSet<object>): Json {
  if (typeof value === "string") return scrubString(value);
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return CIRCULAR;
  if (depth >= MAX_DEPTH) return TRUNCATED;
  seen.add(value);
  const result: Json = Array.isArray(value)
    ? value.map((item) => scrubValue(item, depth + 1, seen))
    : Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          PERSONAL_KEYS.has(normalizeKey(key)) ? REDACTED : scrubValue(item, depth + 1, seen),
        ]),
      );
  seen.delete(value);
  return result;
}

type Dict = Record<string, unknown>;

function isDict(value: unknown): value is Dict {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Request data: no body, no cookies, no query string, only harmless headers. */
function scrubRequest(request: Dict): Dict {
  const {
    data: _data,
    cookies: _cookies,
    query_string: _query,
    env: _env,
    headers,
    url,
    ...rest
  } = request;
  const safe: Dict = { ...rest };
  if (typeof url === "string") safe.url = stripQuery(url);
  if (isDict(headers)) {
    safe.headers = Object.fromEntries(
      Object.entries(headers)
        .filter(([name]) => SAFE_HEADERS.has(name.toLowerCase()))
        .map(([name, header]) => [
          name,
          typeof header === "string" && name.toLowerCase() === "referer"
            ? stripQuery(header)
            : header,
        ]),
    );
  }
  return safe;
}

/**
 * Returns a scrubbed copy of a Sentry event (or any JSON-like object). The `user` is reduced to
 * its id (Sentry would otherwise keep emails or IP addresses), the request loses everything
 * personal, and the Next.js request path loses its query string.
 */
export function scrubEvent<T extends object>(event: T): T {
  const copy: Dict = { ...(event as Dict) };
  if (isDict(copy.user)) {
    copy.user = typeof copy.user.id === "string" ? { id: copy.user.id } : {};
  }
  if (isDict(copy.request)) copy.request = scrubRequest(copy.request);
  if (isDict(copy.contexts) && isDict(copy.contexts.nextjs)) {
    const nextjs = copy.contexts.nextjs;
    copy.contexts = {
      ...copy.contexts,
      nextjs:
        typeof nextjs.request_path === "string"
          ? { ...nextjs, request_path: stripQuery(nextjs.request_path) }
          : nextjs,
    };
  }
  return scrubValue(copy, 0, new WeakSet()) as T;
}
