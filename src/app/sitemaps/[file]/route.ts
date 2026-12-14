import { urlsetXml } from "@/domain/seo/sitemap";
import { isLocale, locales } from "@/i18n/locales";
import { sitemapPages } from "@/lib/sitemap";
import { sitemapUrls } from "@/lib/sitemap-xml";

export function generateStaticParams() {
  return locales.map((locale) => ({ file: `${locale}.xml` }));
}

/** F-025 CA-4: one language's sitemap, with hreflang alternates (CA-3). */
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const locale = file.replace(/\.xml$/, "");
  if (!file.endsWith(".xml") || !isLocale(locale)) return new Response(null, { status: 404 });
  const xml = urlsetXml(sitemapUrls(await sitemapPages(), locale));
  return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
