import type { NextRequest } from "next/server";

import { isSearchable } from "@/domain/search/search";
import { isLocale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";
import { getSuggestions } from "@/lib/search";

/**
 * F-023 CA-5, plan D-2 (approved exception to constitution IX): suggestions while typing, fetched
 * by the search box. No personal data; the CDN serves repeated queries.
 */
const CACHE = "public, max-age=60, s-maxage=300, stale-while-revalidate=3600";

export async function GET(request: NextRequest): Promise<Response> {
  const params = request.nextUrl.searchParams;
  const locale = params.get("locale");
  if (!isLocale(locale)) {
    return Response.json({ error: "locale" }, { status: 400 });
  }
  const query = params.get("q") ?? "";
  const found = isSearchable(query) ? await getSuggestions(locale, query) : [];
  const products = found.map(({ name, slug }) => ({
    name,
    href: getPathname({ locale, href: { pathname: "/products/[slug]", params: { slug } } }),
  }));
  return Response.json({ products }, { headers: { "Cache-Control": CACHE } });
}
