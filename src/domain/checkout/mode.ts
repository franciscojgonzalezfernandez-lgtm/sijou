/**
 * F-032 CA-10: which Stripe account a deployment talks to. Kept apart from the other checkout
 * rules because the environment check (`src/env.ts`) loads it everywhere, the proxy included.
 */

export type PaymentsMode =
  /** No keys: the cart keeps its «available soon» button. */
  | { kind: "off" }
  | { kind: "test" }
  | { kind: "live" }
  /** Keys that must not be used here; `variable` names the one to fix. */
  | { kind: "error"; variable: string; reason: string };

export const STRIPE_SECRET_KEY = "STRIPE_SECRET_KEY";
export const STRIPE_PUBLISHABLE_KEY = "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY";

type KeyMode = "test" | "live";

const modeOf = (key: string, prefixes: RegExp): KeyMode | null => {
  const match = prefixes.exec(key);
  return match ? (match[1] as KeyMode) : null;
};

/**
 * CA-10: test keys everywhere except production; never a live key on a preview or a laptop, and
 * never a secret key of one mode with a publishable key of the other. Both keys or none.
 */
export function stripeMode(
  secret: string | undefined,
  publishable: string | undefined,
  vercelEnv: string | undefined,
): PaymentsMode {
  if (!secret && !publishable) return { kind: "off" };
  if (!secret) return { kind: "error", variable: STRIPE_SECRET_KEY, reason: "missing" };
  if (!publishable) return { kind: "error", variable: STRIPE_PUBLISHABLE_KEY, reason: "missing" };

  const secretMode = modeOf(secret, /^[sr]k_(test|live)_/);
  if (!secretMode) {
    return { kind: "error", variable: STRIPE_SECRET_KEY, reason: "is not a Stripe secret key" };
  }
  const publishableMode = modeOf(publishable, /^pk_(test|live)_/);
  if (!publishableMode) {
    return {
      kind: "error",
      variable: STRIPE_PUBLISHABLE_KEY,
      reason: "is not a Stripe publishable key",
    };
  }
  if (secretMode !== publishableMode) {
    return {
      kind: "error",
      variable: STRIPE_PUBLISHABLE_KEY,
      reason: `is a ${publishableMode} key but ${STRIPE_SECRET_KEY} is a ${secretMode} key`,
    };
  }
  if (secretMode === "live" && vercelEnv !== "production") {
    return {
      kind: "error",
      variable: STRIPE_SECRET_KEY,
      reason: "is a live key: only production may use one (F-032 CA-10)",
    };
  }
  return { kind: secretMode };
}
