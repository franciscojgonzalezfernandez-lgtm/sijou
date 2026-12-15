import { z } from "zod";

import { type PaymentsMode, stripeMode } from "./domain/checkout/mode";

/** An optional URL; an empty value (as in .env.example) counts as unset. */
const optionalUrl = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.url({ protocol: /^https?$/ }).optional(),
);

/** Optional text; an empty value (as in .env.example) counts as unset. */
const optionalText = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.string().trim().optional(),
);

/**
 * Server environment schema (F-002 CA-6). Validated when Next.js and Payload start,
 * so a missing variable fails fast with its name instead of failing at first use.
 */
export const serverEnvSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  PAYLOAD_SECRET: z.string().min(32, "must be at least 32 characters"),
  NEXT_PUBLIC_SITE_URL: z.url({ protocol: /^https?$/ }),
  // F-005: optional. Without a DSN Sentry stays off; a mistyped one fails here, not in silence.
  SENTRY_DSN: optionalUrl,
  // F-032: optional. Without the two keys the shop does not take payments. A restricted key
  // (rk_…) is preferred to the full secret key (plan D-2).
  STRIPE_SECRET_KEY: optionalText,
  NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: optionalText,
  // F-033: the signing secret of this environment's webhook destination.
  STRIPE_WEBHOOK_SECRET: optionalText,
  // F-032 D-7: the switch for «Pagar». Only "on" takes payments, and only with the three values
  // above; anything else leaves the keys in place and the button off.
  PAYMENTS: optionalText,
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

type Source = Record<string, string | undefined>;

/**
 * F-002 CA-2 (30-11-2026): every Vercel preview shares one database, the Neon branch `preview`,
 * set as PREVIEW_DATABASE_URL. On a preview DATABASE_URL is ignored, because once per-preview
 * branching is off it points at production: without PREVIEW_DATABASE_URL a preview fails to
 * start instead of touching production data.
 */
function withPreviewDatabase(source: Source): Source {
  if (source.VERCEL_ENV !== "preview") return source;
  return { ...source, DATABASE_URL: source.PREVIEW_DATABASE_URL };
}

/**
 * Without an explicit site URL, derive it from Vercel's system variables: production uses the
 * project's production domain (never the per-deployment host, which sits behind Vercel
 * Authentication), previews use their own deployment host.
 */
function withDefaults(raw: Source): Source {
  const source = withPreviewDatabase(raw);
  if (source.NEXT_PUBLIC_SITE_URL) return source;
  const host =
    (source.VERCEL_ENV === "production" ? source.VERCEL_PROJECT_PRODUCTION_URL : undefined) ??
    source.VERCEL_URL;
  return host ? { ...source, NEXT_PUBLIC_SITE_URL: `https://${host}` } : source;
}

/**
 * Origins allowed to make cookie-authenticated requests to Payload (its CSRF allowlist).
 * A deployment is reachable on several hosts (production domain, branch alias, deployment URL);
 * the admin panel must work on whichever one the browser opened.
 */
export function trustedOrigins(source: Source, siteURL: string): string[] {
  const hosts = [source.VERCEL_PROJECT_PRODUCTION_URL, source.VERCEL_BRANCH_URL, source.VERCEL_URL];
  const origins = [
    new URL(siteURL).origin,
    ...hosts.filter((host): host is string => Boolean(host)).map((host) => `https://${host}`),
  ];
  return [...new Set(origins)];
}

export function parseServerEnv(source: Source): ServerEnv {
  const result = serverEnvSchema.safeParse(withDefaults(source));
  if (result.success) {
    // F-032 CA-10: a live Stripe key outside production, or keys of two modes, stop the start.
    const payments = paymentsModeOf(result.data, source);
    if (payments.kind === "error") {
      throw new Error(
        `Invalid environment variables (see .env.example):\n- ${payments.variable}: ${payments.reason}`,
      );
    }
    return result.data;
  }
  const problems = result.error.issues.map((issue) => {
    const path = issue.path.join(".");
    // On previews the database URL comes from PREVIEW_DATABASE_URL (withPreviewDatabase).
    const name =
      path === "DATABASE_URL" && source.VERCEL_ENV === "preview" ? "PREVIEW_DATABASE_URL" : path;
    const value = source[name];
    return value === undefined || value === ""
      ? `- ${name}: missing`
      : `- ${name}: ${issue.message}`;
  });
  throw new Error(`Invalid environment variables (see .env.example):\n${problems.join("\n")}`);
}

/** F-032 CA-10: off, test or live, from the two Stripe keys and where this runs. */
export function paymentsModeOf(env: ServerEnv, source: Source): PaymentsMode {
  return stripeMode(
    env.STRIPE_SECRET_KEY,
    env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY,
    source.VERCEL_ENV,
  );
}

let cached: ServerEnv | undefined;

/** Validated server environment, parsed once per process. */
export function serverEnv(): ServerEnv {
  cached ??= parseServerEnv(process.env);
  return cached;
}
