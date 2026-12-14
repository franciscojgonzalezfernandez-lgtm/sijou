import { latest, sitemapIndexXml } from "@/domain/seo/sitemap";
import { locales } from "@/i18n/locales";
import { absoluteUrl } from "@/lib/seo";
import { sitemapPages } from "@/lib/sitemap";

/** F-025 CA-4 (plan D-3): the sitemap index, one sitemap per language. */
export async function GET() {
  const pages = await sitemapPages();
  const xml = sitemapIndexXml(
    locales.map((locale) => ({
      loc: absoluteUrl(`/sitemaps/${locale}.xml`),
      lastmod: latest(pages.filter((page) => page.paths[locale]).map((page) => page.lastmod)),
    })),
  );
  return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
