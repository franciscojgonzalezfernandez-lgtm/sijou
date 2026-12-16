import { createTranslator } from "next-intl";

import { isLocale, type Locale } from "@/i18n/locales";

import de from "../../messages/de.json";
import en from "../../messages/en.json";
import es from "../../messages/es.json";

const MESSAGES = { es, en, de } as const;

export interface SlipOrder {
  number: string;
  createdAt: string;
  locale: string;
  shippingName: string;
  company?: string | null;
  addressLine1: string;
  addressLine2?: string | null;
  postalCode: string;
  city: string;
  state?: string | null;
  country: string;
  lines?:
    | {
        name: string;
        sku?: string | null;
        kind: "product" | "packaging";
        quantity: number;
        status: string;
      }[]
    | null;
}

const escape = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const STYLE = `
  body { font: 12pt/1.45 system-ui, sans-serif; color: #1a1a1a; margin: 2rem; }
  header { display: flex; justify-content: space-between; gap: 2rem; flex-wrap: wrap; }
  h1 { font-size: 20pt; margin: 0 0 .25rem; }
  h2 { font-size: 11pt; text-transform: uppercase; letter-spacing: .04em; margin: 1.5rem 0 .25rem; }
  p { margin: 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 1.5rem; }
  th, td { text-align: left; padding: .45rem .5rem; border-bottom: 1px solid #bbb; }
  th:first-child, td:first-child { width: 5rem; }
  .packaging { margin-top: 1.5rem; padding: .75rem 1rem; border: 2px solid #1a1a1a; font-weight: 600; }
  footer { margin-top: 2.5rem; }
  @media print { body { margin: 0; } }
`;

/**
 * F-040 CA-10, plan D-6: the slip that travels in the parcel. No prices (it may be a gift), in
 * the customer's language, with the packaging standing out for whoever packs. Lines refunded for
 * lack of stock are not in the parcel, so not on the slip.
 */
export function packingSlipHtml(order: SlipOrder, storeName: string): string {
  const locale: Locale = isLocale(order.locale) ? order.locale : "es";
  const t = createTranslator({ locale, messages: MESSAGES[locale], namespace: "PackingSlip" });
  const date = new Intl.DateTimeFormat(`${locale}-CH`, {
    dateStyle: "long",
    timeZone: "Europe/Zurich",
  }).format(new Date(order.createdAt));
  const sent = (order.lines ?? []).filter((line) => line.status !== "refunded");
  const products = sent.filter((line) => line.kind === "product");
  const packaging = sent.filter((line) => line.kind === "packaging");
  const address = [
    order.shippingName,
    order.company,
    order.addressLine1,
    order.addressLine2,
    `${order.postalCode} ${order.city}`,
    order.state,
    order.country,
  ].filter((part): part is string => Boolean(part));
  const title = `${t("title")} · ${t("order", { number: order.number })}`;

  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escape(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<header>
<div>
<h1>${escape(t("title"))}</h1>
<p>${escape(storeName)}</p>
</div>
<div>
<p><strong>${escape(t("order", { number: order.number }))}</strong></p>
<p>${escape(t("date", { date }))}</p>
</div>
</header>
<h2>${escape(t("shipTo"))}</h2>
<address>${address.map(escape).join("<br>")}</address>
<table>
<thead><tr><th scope="col">${escape(t("quantity"))}</th><th scope="col">${escape(t("item"))}</th><th scope="col">${escape(t("sku"))}</th></tr></thead>
<tbody>
${products
  .map(
    (line) =>
      `<tr><td>${line.quantity}</td><td>${escape(line.name)}</td><td>${escape(line.sku ?? "")}</td></tr>`,
  )
  .join("\n")}
</tbody>
</table>
${packaging
  .map(
    (line) =>
      `<p class="packaging">${escape(t("packaging"))}: ${escape(line.name)}${line.quantity > 1 ? ` × ${line.quantity}` : ""}</p>`,
  )
  .join("\n")}
<footer><p>${escape(t("thanks"))}</p></footer>
</main>
</body>
</html>
`;
}
