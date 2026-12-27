/**
 * F-071 D-1: the content pages to audit on a deployment, read from its own sitemap, since
 * production has none of the sample pages CI audits. Prints them as LH_EXTRA_PATHS expects:
 * separated by commas. Fail-safe: without a sitemap it prints nothing and says why on stderr.
 *
 *   LH_BASE_URL=https://… LH_LOCALE=es tsx scripts/lighthouse/sitemap-paths.ts
 */
import { pathToFileURL } from "node:url";

/** The blog index, one article and one content page, by the shape of their translated paths. */
const TEMPLATES = [
  /^\/[a-z]{2}\/blog$/,
  /^\/[a-z]{2}\/blog\/(?!(?:topic|thema|tema|page|seite|pagina)\/)[^/]+$/,
  /^\/[a-z]{2}\/(?:pages|seiten|paginas)\/[^/]+$/,
];

/** The first page of each template in the sitemap, as paths: its host may not be the deployment's. */
export function contentPaths(sitemap: string): string[] {
  const paths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    ([, loc]) => new URL(loc ?? "").pathname,
  );
  return TEMPLATES.flatMap((template) => paths.find((path) => template.test(path)) ?? []);
}

async function main() {
  const { LH_BASE_URL, LH_LOCALE, VERCEL_AUTOMATION_BYPASS_SECRET: bypass } = process.env;
  const url = new URL(`/sitemaps/${LH_LOCALE}.xml`, LH_BASE_URL);
  const response = await fetch(url, {
    headers: bypass ? { "x-vercel-protection-bypass": bypass } : {},
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`${url.pathname} answered ${response.status}`);
  const paths = contentPaths(await response.text());
  console.error(`Content pages in the sitemap: ${paths.join(" ") || "none"}`);
  console.log(paths.join(","));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error: unknown) => {
    console.error(`No content pages: ${error instanceof Error ? error.message : String(error)}`);
  });
}
