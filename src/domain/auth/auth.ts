/** F-007: what the account forms accept, where a sign-in may lead and who may open the panel. */

export type AuthField = "email" | "password" | "name";
export type AuthError = "required" | "email" | "tooShort" | "tooLong";

export type Checked<T> =
  { ok: true; value: T } | { ok: false; errors: Partial<Record<AuthField, AuthError>> };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL = 254;
const MAX_NAME = 100;
/** CA-4 (changed 21-12-2026, F-070 H-11, ASVS 2.1.1): a new password has at least 12 characters. */
export const PASSWORD_MIN = 12;
/** Long enough for any passphrase; it only stops absurd bodies. */
const MAX_PASSWORD = 1000;

const text = (value: FormDataEntryValue | null): string => (typeof value === "string" ? value : "");

function checkEmail(raw: string): AuthError | null {
  const email = raw.trim();
  if (!email) return "required";
  if (email.length > MAX_EMAIL) return "tooLong";
  return EMAIL.test(email) ? null : "email";
}

/**
 * Signing in only needs a password (one chosen before the 12-character rule still works). It is
 * never trimmed: spaces may be part of it.
 */
function checkPassword(password: string): AuthError | null {
  if (password.length === 0) return "required";
  return password.length > MAX_PASSWORD ? "tooLong" : null;
}

/** CA-4: a new password (sign-up, reset) has at least `PASSWORD_MIN` characters. */
function checkNewPasswordValue(password: string): AuthError | null {
  const error = checkPassword(password);
  if (error) return error;
  return [...password].length < PASSWORD_MIN ? "tooShort" : null;
}

function result<T>(errors: Partial<Record<AuthField, AuthError | null>>, value: T): Checked<T> {
  const found = Object.fromEntries(Object.entries(errors).filter(([, error]) => error)) as Partial<
    Record<AuthField, AuthError>
  >;
  return Object.keys(found).length > 0 ? { ok: false, errors: found } : { ok: true, value };
}

export function checkSignIn(get: (name: AuthField) => FormDataEntryValue | null) {
  const email = text(get("email"));
  const password = text(get("password"));
  return result(
    { email: checkEmail(email), password: checkPassword(password) },
    { email: email.trim().toLowerCase(), password },
  );
}

/**
 * CA-2 (changed 21-12-2026, F-070 H-12): signing up asks for the name and the email only; the
 * password is chosen from the link of the email, so nobody can register someone else's address.
 */
export function checkSignUp(get: (name: AuthField) => FormDataEntryValue | null) {
  const name = text(get("name")).trim();
  const email = text(get("email"));
  return result(
    { email: checkEmail(email), name: name.length > MAX_NAME ? "tooLong" : null },
    { email: email.trim().toLowerCase(), name },
  );
}

export function checkEmailOnly(get: (name: AuthField) => FormDataEntryValue | null) {
  const email = text(get("email"));
  return result({ email: checkEmail(email) }, { email: email.trim().toLowerCase() });
}

export function checkNewPassword(get: (name: AuthField) => FormDataEntryValue | null) {
  const password = text(get("password"));
  return result({ password: checkNewPasswordValue(password) }, { password });
}

/**
 * Where to go after signing in: only a path of this site, never another host (no open
 * redirects), and never the panel.
 */
export function safeNext(value: unknown, fallback: string): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) {
    return fallback;
  }
  // F-070: browsers drop tabs and line breaks from a URL, so «/\t/evil.example» would become
  // «//evil.example», another host.
  if (value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) return fallback;
  if (/^\/(admin|api)(\/|$|\?)/.test(value)) return fallback;
  return value;
}

/** CA-5: a window of failures; past the limit, sign-in is refused until the window moves on. */
export const ATTEMPT_LIMIT = 5;
export const ATTEMPT_WINDOW_MS = 15 * 60_000;

/**
 * F-070 CA-2: new Stripe checkout sessions one IP may open in the same window. Changing the cart
 * opens a new one, so a customer who hesitates needs room; a script that loops does not get it.
 */
export const CHECKOUT_SESSION_LIMIT = 20;

/** F-061: confirmations of an overdue reservation's choice, per IP in the same window. */
export const RESERVATION_ATTEMPT_LIMIT = 20;

export function isLimited(countInWindow: number, limit: number = ATTEMPT_LIMIT): boolean {
  return countInWindow >= limit;
}

/** CA-6: the panel is for the admin collection only. */
export function canOpenPanel(user: { collection?: unknown } | null | undefined): boolean {
  return user?.collection === "users";
}
