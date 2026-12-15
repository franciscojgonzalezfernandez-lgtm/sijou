import { describe, expect, it } from "vitest";

import { packingSlipHtml, type SlipOrder } from "./packing-slip";

const order: SlipOrder = {
  number: "SJ-2027-000007",
  createdAt: "2027-01-15T11:30:00.000Z",
  locale: "de",
  shippingName: "Ana <b>Muster</b>",
  company: "Muster & Co",
  addressLine1: "Bahnhofstrasse 1",
  addressLine2: null,
  postalCode: "8001",
  city: "Zürich",
  state: null,
  country: "CH",
  lines: [
    { name: "Lavendelcreme", sku: "CR-50", kind: "product", quantity: 2, status: "allocated" },
    { name: "Reisseife", sku: null, kind: "product", quantity: 1, status: "refunded" },
    { name: "Geschenkbox", sku: "PK", kind: "packaging", quantity: 1, status: "allocated" },
  ],
};

describe("F-040 CA-10: the packing slip", () => {
  it("is in the customer's language, without prices, with the packaging standing out", () => {
    const html = packingSlipHtml(order, "Sijôu");
    expect(html).toContain('<html lang="de">');
    expect(html).toContain("<title>Lieferschein · Bestellung SJ-2027-000007</title>");
    expect(html).toContain("15. Januar 2027");
    expect(html).toContain("<td>2</td><td>Lavendelcreme</td><td>CR-50</td>");
    expect(html).toContain('<p class="packaging">Verpackung: Geschenkbox</p>');
    expect(html).not.toContain("CHF");
  });

  it("leaves out what was refunded for lack of stock and escapes what the customer typed", () => {
    const html = packingSlipHtml(order, "Sijôu");
    expect(html).not.toContain("Reisseife");
    expect(html).toContain("Ana &lt;b&gt;Muster&lt;/b&gt;<br>Muster &amp; Co<br>Bahnhofstrasse 1");
    expect(html).not.toContain("<b>Muster");
  });

  it("falls back to Spanish and counts several packagings", () => {
    const html = packingSlipHtml(
      {
        ...order,
        locale: "fr",
        lines: [{ name: 'Caja "regalo"', kind: "packaging", quantity: 2, status: "allocated" }],
      },
      "Sijôu",
    );
    expect(html).toContain('<html lang="es">');
    expect(html).toContain("Packaging: Caja &quot;regalo&quot; × 2");
    expect(packingSlipHtml({ ...order, lines: null }, "Sijôu")).toContain("<tbody>");
  });
});
