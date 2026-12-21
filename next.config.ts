import { withPayload } from "@payloadcms/next/withPayload";
import { withSentryConfig } from "@sentry/nextjs/config";
import createNextIntlPlugin from "next-intl/plugin";
import type { NextConfig } from "next";
import {
  PHASE_DEVELOPMENT_SERVER,
  PHASE_PRODUCTION_BUILD,
  PHASE_PRODUCTION_SERVER,
} from "next/constants";

import { contentSecurityPolicy } from "./src/domain/security/csp";
import { isIndexable } from "./src/domain/seo/sitemap";
import { serverEnv } from "./src/env";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const noindex = [{ key: "X-Robots-Tag", value: "noindex, nofollow" }];

/**
 * Baseline security headers on every response. HSTS is sent here too (F-070, ASVS 14.4.5), not
 * left to the host: browsers ignore it over http://localhost. The enforced CSP only sets the
 * directives that cannot block a script or a style; the full list of origins (F-070 CA-1, plan
 * D-5) is sent as Report-Only, with reports to Sentry, until real visits show it blocks nothing
 * it should allow.
 */
const securityHeaders = (dev: boolean) => [
  { key: "Strict-Transport-Security", value: "max-age=63072000" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
  },
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'",
  },
  {
    key: "Content-Security-Policy-Report-Only",
    value: contentSecurityPolicy({ sentryDsn: process.env.SENTRY_DSN, dev }),
  },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // F-002 CA-8: belt and braces on top of robots.txt. F-025 CA-9 (plan D-4): every environment
  // but the launched production one (`SITE_INDEXABLE=on`, F-072) is kept out of search engines.
  headers: () =>
    Promise.resolve([
      {
        source: "/:path*",
        headers: securityHeaders(process.env.NODE_ENV === "development"),
      },
      ...(isIndexable(process.env)
        ? [
            { source: "/admin/:path*", headers: noindex },
            { source: "/admin", headers: noindex },
            { source: "/api/:path*", headers: noindex },
          ]
        : [{ source: "/:path*", headers: noindex }]),
    ]),
};

// F-002 CA-6: refuse to build or serve when a required variable is missing.
// Other phases (typegen, lint, info) do not need the runtime environment.
const RUNTIME_PHASES = new Set([
  PHASE_DEVELOPMENT_SERVER,
  PHASE_PRODUCTION_BUILD,
  PHASE_PRODUCTION_SERVER,
]);

// F-005: source maps are uploaded only with SENTRY_AUTH_TOKEN (Vercel build, D-7) and deleted
// from the deployment afterwards; without the token none are generated, so none go public.
const uploadSourceMaps = Boolean(process.env.SENTRY_AUTH_TOKEN);

export default function config(phase: string): NextConfig {
  if (RUNTIME_PHASES.has(phase)) serverEnv();
  return withSentryConfig(
    withPayload(withNextIntl(nextConfig), { devBundleServerPackages: false }),
    {
      // SENTRY_ORG, SENTRY_PROJECT and SENTRY_AUTH_TOKEN are read from the environment.
      silent: !process.env.CI,
      telemetry: false,
      sourcemaps: { disable: !uploadSourceMaps, deleteSourcemapsAfterUpload: true },
      release: { create: uploadSourceMaps },
      widenClientFileUpload: true,
      // D-6: errors only. No build-time tracing instrumentation, no route manifest, no tunnel.
      buildTimeInstrumentation: false,
      routeManifestInjection: false,
    },
  );
}
