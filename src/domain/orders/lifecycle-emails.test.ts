import { describe, expect, it } from "vitest";

import { routing } from "@/i18n/routing";

import {
  MY_ORDERS_SEGMENT,
  customerLineStatus,
  customerStatus,
  deliveredEmail,
  isAccessToken,
  myOrdersPath,
  myOrdersUrl,
  payUrl,
  reservationReadyEmail,
  safeTrackingUrl,
  shippedEmail,
  type LifecycleOrder,
} from "./lifecycle-emails";

// Made up, in the shape of a real one (43 URL-safe characters).
const TOKEN = "sample-link_".padEnd(43, "x");
const ORIGIN = "https://shop.example";

const order: LifecycleOrder = {
  id: 41,
  number: "SJ-2026-000041",
  locale: "de",
  email: "ana@example.com",
  shippingName: "Ana Muster",
  accessToken: TOKEN,
};

const parcel = {
  id: "parcel-1",
  carrier: "Die Post",
  trackingNumber: "99.00.123",
  trackingUrl: "https://example.test/track/99.00.123",
};

describe("«Mis pedidos» link (CA-3)", () => {
  it("has its own words in each language, the same ones the router knows", () => {
    expect(myOrdersPath("es", TOKEN)).toBe(`/es/mis-pedidos/${TOKEN}`);
    expect(myOrdersPath("en", TOKEN)).toBe(`/en/my-orders/${TOKEN}`);
    // F-042 plan D-12: the page that pays an edit's difference.
    expect(payUrl("https://sijou.ch/", "de", TOKEN)).toBe(`https://sijou.ch/de/bezahlen/${TOKEN}`);
    expect(payUrl("https://sijou.ch", "es", TOKEN)).toBe(`https://sijou.ch/es/pagar/${TOKEN}`);
    expect(myOrdersPath("de", TOKEN)).toBe(`/de/meine-bestellungen/${TOKEN}`);
    const routed = routing.pathnames["/my-orders/[token]"];
    for (const locale of ["es", "en", "de"] as const) {
      expect(routed[locale]).toBe(`/${MY_ORDERS_SEGMENT[locale]}/[token]`);
    }
  });

  it("is absolute in an email, whatever the origin's trailing slash", () => {
    expect(myOrdersUrl(ORIGIN, "es", TOKEN)).toBe(`${ORIGIN}/es/mis-pedidos/${TOKEN}`);
    expect(myOrdersUrl(`${ORIGIN}/`, "en", TOKEN)).toBe(`${ORIGIN}/en/my-orders/${TOKEN}`);
  });

  it("only looks up what looks like a token of ours", () => {
    expect(isAccessToken(TOKEN)).toBe(true);
    // The migration's tokens: two UUIDs without dashes.
    expect(isAccessToken("a".repeat(64))).toBe(true);
    expect(isAccessToken("short")).toBe(false);
    expect(isAccessToken(`${TOKEN}/../x`)).toBe(false);
    expect(isAccessToken(`${TOKEN}'; DROP`)).toBe(false);
    expect(isAccessToken("a".repeat(129))).toBe(false);
    expect(isAccessToken(undefined)).toBe(false);
    expect(isAccessToken(12345678901234567890123456789012)).toBe(false);
  });
});

describe("«Tu pedido está en camino» (CA-1)", () => {
  const lines = [
    { name: "Reisseife", quantity: 2, image: "https://cdn.example/soap-192.jpg" },
    { name: "Geschenkbox", quantity: 1, image: null },
  ];

  it("goes to the customer in the order's language, with the parcel's lines and tracking", () => {
    const email = shippedEmail(order, parcel, lines, false, ORIGIN);
    expect(email).toMatchObject({
      template: "order-shipped",
      locale: "de",
      to: "ana@example.com",
      orderId: 41,
    });
    expect(email.data).toEqual({
      number: "SJ-2026-000041",
      lines,
      carrier: "Die Post",
      trackingNumber: "99.00.123",
      trackingUrl: "https://example.test/track/99.00.123",
      moreToCome: false,
      myOrdersUrl: `${ORIGIN}/de/meine-bestellungen/${TOKEN}`,
    });
  });

  it("CA-5, D-2: one key per parcel, so each parcel sends its own and none sends two", () => {
    const first = shippedEmail(order, parcel, lines, true, ORIGIN);
    const again = shippedEmail(order, parcel, lines, true, ORIGIN);
    const second = shippedEmail(order, { ...parcel, id: "parcel-2" }, lines, false, ORIGIN);
    expect(first.key).toBe("order-shipped:41:parcel-1");
    expect(again.key).toBe(first.key);
    expect(second.key).toBe("order-shipped:41:parcel-2");
    expect(first.data.moreToCome).toBe(true);
  });

  it("keeps a parcel without tracking as it is (edge case of the spec)", () => {
    const email = shippedEmail(
      { ...order, locale: "es" },
      { ...parcel, trackingNumber: "77", trackingUrl: null },
      lines,
      false,
      ORIGIN,
    );
    expect(email.locale).toBe("es");
    expect(email.data).toMatchObject({ trackingNumber: "77", trackingUrl: null });
  });

  it("takes of each line only what the email shows", () => {
    const extra = [{ name: "Seife", quantity: 1, image: null, unitPrice: 900 }];
    expect(shippedEmail(order, parcel, extra, false, ORIGIN).data.lines).toEqual([
      { name: "Seife", quantity: 1, image: null },
    ]);
  });
});

describe("the thank-you that asks for an opinion (CA-2)", () => {
  it("goes once per order, in its language, with the «Mis pedidos» link", () => {
    const email = deliveredEmail({ ...order, locale: "en" }, ORIGIN);
    expect(email).toEqual({
      key: "order-delivered:41",
      template: "order-delivered",
      locale: "en",
      to: "ana@example.com",
      orderId: 41,
      data: {
        number: "SJ-2026-000041",
        name: "Ana Muster",
        myOrdersUrl: `${ORIGIN}/en/my-orders/${TOKEN}`,
      },
    });
    // CA-5 (D-3): the last parcel and the admin's button give the same key.
    expect(deliveredEmail(order, ORIGIN).key).toBe(email.key);
  });
});

describe("the reservation that has its stock (F-060 CA-11)", () => {
  it("goes once per order, with its products and no prices", () => {
    const lines = [{ name: "Reisseife", quantity: 2, image: null, unitPrice: 800 }];
    expect(reservationReadyEmail(order, lines, ORIGIN)).toEqual({
      key: "reservation-ready:41",
      template: "reservation-ready",
      locale: "de",
      to: "ana@example.com",
      orderId: 41,
      data: {
        number: "SJ-2026-000041",
        lines: [{ name: "Reisseife", quantity: 2, image: null }],
        myOrdersUrl: `${ORIGIN}/de/meine-bestellungen/${TOKEN}`,
      },
    });
  });
});

describe("what «Mis pedidos» tells the customer", () => {
  it("turns the panel's states into the customer's five", () => {
    expect(customerStatus("paid")).toBe("received");
    expect(customerStatus("reserved")).toBe("reserved");
    expect(customerStatus("preparing")).toBe("preparing");
    expect(customerStatus("shipped")).toBe("shipped");
    expect(customerStatus("delivered")).toBe("delivered");
    expect(customerStatus("exchange")).toBe("delivered");
    expect(customerStatus("cancelled")).toBe("cancelled");
    expect(customerStatus("refunded")).toBe("cancelled");
    expect(customerStatus("something-new")).toBe("received");
  });

  it("tells each line as sent, waiting or given back", () => {
    expect(customerLineStatus("shipped")).toBe("shipped");
    expect(customerLineStatus("refunded")).toBe("refunded");
    expect(customerLineStatus("reserved")).toBe("reserved");
    expect(customerLineStatus("allocated")).toBe("pending");
  });

  it("only lets web links out as tracking links", () => {
    expect(safeTrackingUrl("https://example.test/t/1")).toBe("https://example.test/t/1");
    expect(safeTrackingUrl("http://example.test/t/1")).toBe("http://example.test/t/1");
    expect(safeTrackingUrl("javascript:alert(1)")).toBeNull();
    expect(safeTrackingUrl("not a url")).toBeNull();
    expect(safeTrackingUrl("")).toBeNull();
    expect(safeTrackingUrl(null)).toBeNull();
    expect(safeTrackingUrl(undefined)).toBeNull();
  });
});
