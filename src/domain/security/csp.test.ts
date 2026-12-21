import { describe, expect, it } from "vitest";

import { contentSecurityPolicy, sentryReportUri } from "./csp";

const DSN = "https://abc123@o42.ingest.de.sentry.io/4507";

const directive = (policy: string, name: string) =>
  policy
    .split("; ")
    .find((entry) => entry.startsWith(`${name} `))
    ?.split(" ")
    .slice(1);

describe("F-070 CA-1, plan D-5: the CSP", () => {
  it("reads Sentry's CSP endpoint from the DSN", () => {
    expect(sentryReportUri(DSN)).toBe(
      "https://o42.ingest.de.sentry.io/api/4507/security/?sentry_key=abc123",
    );
  });

  it("has no endpoint without a DSN or with one it cannot read", () => {
    for (const dsn of [
      undefined,
      null,
      "",
      "not a url",
      "http://abc@host/1",
      "https://host/1",
      "https://abc@host/x",
    ]) {
      expect(sentryReportUri(dsn), String(dsn)).toBeNull();
    }
  });

  it("allows the shop, Stripe and the approved services only", () => {
    const policy = contentSecurityPolicy({ sentryDsn: DSN });
    expect(directive(policy, "default-src")).toEqual(["'self'"]);
    expect(directive(policy, "script-src")).toEqual([
      "'self'",
      "'unsafe-inline'",
      "https://*.stripe.com",
      "https://*.js.stripe.com",
      "https://*.stripe.network",
      "https://maps.googleapis.com",
    ]);
    expect(directive(policy, "frame-src")).toContain("https://*.stripe.com");
    expect(directive(policy, "img-src")).toContain("https://*.public.blob.vercel-storage.com");
    expect(directive(policy, "object-src")).toEqual(["'none'"]);
    expect(directive(policy, "frame-ancestors")).toEqual(["'self'"]);
    expect(directive(policy, "report-uri")).toEqual([
      "https://o42.ingest.de.sentry.io/api/4507/security/?sentry_key=abc123",
    ]);
  });

  it("evaluates code only in development, and reports nowhere without Sentry", () => {
    expect(directive(contentSecurityPolicy({ dev: true }), "script-src")).toContain(
      "'unsafe-eval'",
    );
    const policy = contentSecurityPolicy();
    expect(directive(policy, "script-src")).not.toContain("'unsafe-eval'");
    expect(directive(policy, "report-uri")).toBeUndefined();
  });
});
