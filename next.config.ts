import { withPayload } from "@payloadcms/next/withPayload";
import createNextIntlPlugin from "next-intl/plugin";
import type { NextConfig } from "next";
import {
  PHASE_DEVELOPMENT_SERVER,
  PHASE_PRODUCTION_BUILD,
  PHASE_PRODUCTION_SERVER,
} from "next/constants";

import { isIndexable } from "./src/domain/seo/sitemap";
import { serverEnv } from "./src/env";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const noindex = [{ key: "X-Robots-Tag", value: "noindex, nofollow" }];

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
    Promise.resolve(
      isIndexable(process.env)
        ? [
            { source: "/admin/:path*", headers: noindex },
            { source: "/admin", headers: noindex },
            { source: "/api/:path*", headers: noindex },
          ]
        : [{ source: "/:path*", headers: noindex }],
    ),
};

// F-002 CA-6: refuse to build or serve when a required variable is missing.
// Other phases (typegen, lint, info) do not need the runtime environment.
const RUNTIME_PHASES = new Set([
  PHASE_DEVELOPMENT_SERVER,
  PHASE_PRODUCTION_BUILD,
  PHASE_PRODUCTION_SERVER,
]);

export default function config(phase: string): NextConfig {
  if (RUNTIME_PHASES.has(phase)) serverEnv();
  return withPayload(withNextIntl(nextConfig), { devBundleServerPackages: false });
}
