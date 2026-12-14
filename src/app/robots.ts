import type { MetadataRoute } from "next";

import { isIndexable, robotsRules } from "@/domain/seo/sitemap";
import { serverEnv } from "@/env";
import { locales } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";

// F-025 CA-5: the private pages of every language. Checkout joins them when it exists (F-032).
const PRIVATE = ["/account", "/cart", "/search"] as const;

/**
 * F-002 CA-8, F-025 CA-5, CA-9 (plan D-4): open the shop and link the sitemap index only in
 * production with `SITE_INDEXABLE=on` (set at launch, F-072); every other environment is closed.
 */
export default function robots(): MetadataRoute.Robots {
  const blocked = [
    "/admin",
    "/api",
    ...PRIVATE.flatMap((href) => locales.map((locale) => getPathname({ locale, href }))),
  ];
  return robotsRules(isIndexable(process.env), serverEnv().NEXT_PUBLIC_SITE_URL, blocked);
}
