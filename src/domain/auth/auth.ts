/** F-007: what the account forms accept, where a sign-in may lead and who may open the panel. */

export type AuthField = "email" | "password" | "name";
export type AuthError = "required" | "email" | "tooLong";

export type Checked<T> =
  { ok: true; value: T } | { ok: false; errors: Partial<Record<AuthField, AuthError>> };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL = 254;
const MAX_NAME = 100;
/** Long enough for any passphrase; it only stops absurd bodies (CA-4 asks for no minimum). */
const MAX_PASSWORD = 1000;

const text = (value: FormDataEntryValue | null): string => (typeof value === "string" ? value : "");

function checkEmail(raw: string): AuthError | null {
  const email = raw.trim();
  if (!email) return "required";
  if (email.length > MAX_EMAIL) return "tooLong";
  return EMAIL.test(email) ? null : "email";
}

/** CA-4: the password only needs to be there. It is never trimmed: spaces may be part of it. */
function checkPassword(password: string): AuthError | null {
  if (password.length === 0) return "required";
  return password.length > MAX_PASSWORD ? "tooLong" : null;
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

export function checkSignUp(get: (name: AuthField) => FormDataEntryValue | null) {
  const name = text(get("name")).trim();
  const signIn = checkSignIn(get);
  const errors = {
    ...(signIn.ok ? {} : signIn.errors),
    name: name.length > MAX_NAME ? ("tooLong" as const) : null,
  };
  return result(errors, { ...(signIn.ok ? signIn.value : { email: "", password: "" }), name });
}

export function checkEmailOnly(get: (name: AuthField) => FormDataEntryValue | null) {
  const email = text(get("email"));
  return result({ email: checkEmail(email) }, { email: email.trim().toLowerCase() });
}

export function checkNewPassword(get: (name: AuthField) => FormDataEntryValue | null) {
  const password = text(get("password"));
  return result({ password: checkPassword(password) }, { password });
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

export function isLimited(failuresInWindow: number): boolean {
  return failuresInWindow >= ATTEMPT_LIMIT;
}

/** CA-6: the panel is for the admin collection only. */
export function canOpenPanel(user: { collection?: unknown } | null | undefined): boolean {
  return user?.collection === "users";
}
