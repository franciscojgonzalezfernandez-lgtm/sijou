/** F-025 CA-4, CA-5 (plan D-3, D-4): sitemap XML and the crawling rules. */

export interface SitemapUrl {
  /** Absolute URL. */
  loc: string;
  /** ISO date of the last real change. */
  lastmod?: string | null;
  /** Absolute URL of the same page in each language where it exists, by hreflang. */
  alternates?: Readonly<Record<string, string>>;
}

const escapeXml = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const lastmod = (value: string | null | undefined) =>
  value ? `<lastmod>${escapeXml(new Date(value).toISOString())}</lastmod>` : "";

/** One language's sitemap, with the other languages as `xhtml:link` alternates. */
export function urlsetXml(urls: readonly SitemapUrl[]): string {
  const body = urls
    .map((url) => {
      const links = Object.entries(url.alternates ?? {})
        .map(
          ([lang, href]) =>
            `<xhtml:link rel="alternate" hreflang="${escapeXml(lang)}" href="${escapeXml(href)}"/>`,
        )
        .join("");
      return `<url><loc>${escapeXml(url.loc)}</loc>${lastmod(url.lastmod)}${links}</url>`;
    })
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">` +
    `${body}</urlset>`
  );
}

/** The sitemap index: one sitemap per language. */
export function sitemapIndexXml(sitemaps: readonly { loc: string; lastmod?: string | null }[]) {
  const body = sitemaps
    .map((map) => `<sitemap><loc>${escapeXml(map.loc)}</loc>${lastmod(map.lastmod)}</sitemap>`)
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</sitemapindex>`
  );
}

/** The most recent of some ISO dates, or null. */
export function latest(dates: readonly (string | null | undefined)[]): string | null {
  let best: string | null = null;
  for (const date of dates) {
    if (date && (best === null || new Date(date) > new Date(best))) best = date;
  }
  return best;
}

/**
 * D-4: only production with `SITE_INDEXABLE=on` is open to search engines (the final domain is
 * bought for the launch, F-072). Everything else is kept out.
 */
export function isIndexable(env: { VERCEL_ENV?: string; SITE_INDEXABLE?: string }): boolean {
  return env.VERCEL_ENV === "production" && env.SITE_INDEXABLE === "on";
}

export interface RobotsRules {
  rules: { userAgent: string; allow?: string; disallow: string[] };
  sitemap?: string;
}

/** CA-5: the shop is open except `blocked`; a closed site blocks everything. */
export function robotsRules(
  indexable: boolean,
  siteUrl: string,
  blocked: readonly string[],
): RobotsRules {
  if (!indexable) return { rules: { userAgent: "*", disallow: ["/"] } };
  return {
    rules: { userAgent: "*", allow: "/", disallow: [...blocked] },
    sitemap: new URL("/sitemap.xml", siteUrl).toString(),
  };
}
