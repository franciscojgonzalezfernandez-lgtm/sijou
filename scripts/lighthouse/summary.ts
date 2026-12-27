/**
 * F-071 D-2: the results of a Lighthouse CI run as a Markdown table, a row per page with the
 * median of its runs. Prints nothing when there are no results.
 *
 *   tsx scripts/lighthouse/summary.ts [.lighthouseci]
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** The part of a Lighthouse report the table reads. */
export interface Report {
  requestedUrl: string;
  categories: Record<string, { score: number | null } | undefined>;
  audits: Record<string, { numericValue?: number; details?: unknown } | undefined>;
}

const CATEGORIES = [
  ["performance", "Perf"],
  ["accessibility", "A11y"],
  ["best-practices", "BP"],
  ["seo", "SEO"],
] as const;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/** Bytes of JavaScript transferred: what `resource-summary:script:size` asserts. */
function scriptBytes(report: Report): number {
  const details = report.audits["resource-summary"]?.details as
    { items?: { resourceType: string; transferSize: number }[] } | undefined;
  return details?.items?.find((item) => item.resourceType === "script")?.transferSize ?? 0;
}

export function summaryTable(reports: Report[], links: Record<string, string>): string {
  if (reports.length === 0) return "";
  const rows = [...new Set(reports.map((report) => report.requestedUrl))].sort().map((url) => {
    const runs = reports.filter((report) => report.requestedUrl === url);
    const scores = CATEGORIES.map(([id]) =>
      Math.round(median(runs.map((run) => run.categories[id]?.score ?? 0)) * 100),
    );
    const lcp = median(
      runs.map((run) => run.audits["largest-contentful-paint"]?.numericValue ?? 0),
    );
    const kilobytes = Math.round(median(runs.map(scriptBytes)) / 1000);
    const { pathname, search } = new URL(url);
    const page = `\`${decodeURI(pathname + search)}\``;
    const cells = [
      links[url] ? `[${page}](${links[url]})` : page,
      ...scores,
      `${(lcp / 1000).toFixed(1)} s`,
      `${kilobytes} kB`,
    ];
    return `| ${cells.join(" | ")} |`;
  });
  const heads = ["Page", ...CATEGORIES.map(([, label]) => label), "LCP", "JS"];
  return [`| ${heads.join(" | ")} |`, `|---|${"---:|".repeat(heads.length - 1)}`, ...rows, ""].join(
    "\n",
  );
}

function main(folder: string) {
  if (!existsSync(folder)) return;
  const read = (name: string) => JSON.parse(readFileSync(join(folder, name), "utf8")) as unknown;
  const reports = readdirSync(folder)
    .filter((name) => /^lhr-.*\.json$/.test(name))
    .map((name) => read(name) as Report);
  const links = existsSync(join(folder, "links.json"))
    ? (read("links.json") as Record<string, string>)
    : {};
  process.stdout.write(summaryTable(reports, links));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv[2] ?? ".lighthouseci");
}
