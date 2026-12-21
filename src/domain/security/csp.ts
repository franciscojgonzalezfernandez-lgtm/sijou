/**
 * F-070 CA-1, plan D-5: the shop's Content Security Policy as a list of allowed origins. A CSP
 * with nonces would make every page render on every visit (it cannot coexist with partial
 * prerendering), so scripts are limited by origin, with `'unsafe-inline'` for the inline scripts
 * Next.js hydrates the page with. It ships as `Content-Security-Policy-Report-Only` first: it
 * blocks nothing and reports to Sentry what it would block, so the list can be checked on real
 * visits (Stripe's checkout, the panel's uploads) before it is enforced.
 */

/** Stripe's embedded checkout and Stripe.js (docs.stripe.com/security/guide#content-security-policy). */
const STRIPE = ["https://*.stripe.com", "https://*.js.stripe.com", "https://*.stripe.network"];
/** Address autocomplete inside Stripe's form. */
const GOOGLE_MAPS = "https://maps.googleapis.com";
/** Product photos on Vercel Blob (F-011), shown as they are in the panel. */
const BLOB = "https://*.public.blob.vercel-storage.com";
/** The panel's user avatars (Payload). */
const GRAVATAR = "https://www.gravatar.com";

/**
 * Sentry's endpoint for CSP reports, from the DSN (`https://KEY@HOST/PROJECT`). Null without a
 * DSN (local, CI, forks) or with one it cannot read.
 */
export function sentryReportUri(dsn: string | null | undefined): string | null {
  if (!dsn) return null;
  let url: URL;
  try {
    url = new URL(dsn);
  } catch {
    return null;
  }
  const project = url.pathname.replace(/^\/+|\/+$/g, "");
  if (url.protocol !== "https:" || !url.username || !/^\d+$/.test(project)) return null;
  return `https://${url.host}/api/${project}/security/?sentry_key=${url.username}`;
}

export interface CspOptions {
  sentryDsn?: string | null;
  /** `next dev` evaluates code for Fast Refresh. */
  dev?: boolean;
}

/** The policy, one directive after another. */
export function contentSecurityPolicy({ sentryDsn, dev = false }: CspOptions = {}): string {
  const report = sentryReportUri(sentryDsn);
  const directives: [string, ...string[]][] = [
    ["default-src", "'self'"],
    [
      "script-src",
      "'self'",
      "'unsafe-inline'",
      ...(dev ? ["'unsafe-eval'"] : []),
      ...STRIPE,
      GOOGLE_MAPS,
    ],
    ["style-src", "'self'", "'unsafe-inline'"],
    ["img-src", "'self'", "data:", "blob:", BLOB, GRAVATAR, ...STRIPE],
    ["font-src", "'self'", "data:"],
    ["connect-src", "'self'", ...STRIPE, GOOGLE_MAPS],
    ["frame-src", "'self'", ...STRIPE],
    ["media-src", "'self'", "blob:", BLOB],
    ["worker-src", "'self'", "blob:"],
    ["form-action", "'self'", ...STRIPE],
    ["frame-ancestors", "'self'"],
    ["base-uri", "'self'"],
    ["object-src", "'none'"],
    ...(report ? [["report-uri", report] as [string, string]] : []),
  ];
  return directives.map((directive) => directive.join(" ")).join("; ");
}
