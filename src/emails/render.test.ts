import { describe, expect, it } from "vitest";

import type { Locale } from "@/i18n/locales";

import { renderEmail } from "./render";

const settings = {
  storeName: "Sijôu",
  contactEmail: "hola@example.com",
  impressumAddress: "Musterstrasse 1\n8000 Zürich",
};

const SUBJECTS: Record<Locale, string> = {
  es: "Email de prueba de Sijôu",
  en: "Test email from Sijôu",
  de: "Test-E-Mail von Sijôu",
};

describe("renderEmail", () => {
  it.each(Object.entries(SUBJECTS) as [Locale, string][])(
    "renders the test email in %s: subject, lang, footer and plain text (CA-5)",
    async (locale, subject) => {
      const email = await renderEmail("test", {
        locale,
        settings,
        data: { requestedAt: "2026-12-06T10:00:00.000Z" },
      });
      expect(email.subject).toBe(subject);
      expect(email.html).toContain(`lang="${locale}"`);
      expect(email.html).toContain(`<title>${subject}</title>`);
      expect(email.html).toContain("hola@example.com");
      expect(email.html).toContain("8000 Zürich");
      expect(email.text).not.toContain("<");
      expect(email.text).toContain("Sijôu");
      expect(email.text).toContain("2026");
    },
  );

  it("falls back to 'reply to this email' without a contact address", async () => {
    const email = await renderEmail("test", {
      locale: "en",
      settings: { ...settings, contactEmail: null },
      data: {},
    });
    expect(email.text).toContain("Just reply to this email");
  });

  it("renders the admin password reset in Spanish with the link (D-6)", async () => {
    const url = "https://shop.example/admin/reset/abc123";
    const email = await renderEmail("admin-password-reset", {
      locale: "de",
      settings,
      data: { url },
    });
    expect(email.subject).toContain("Restablecer tu contraseña");
    expect(email.html).toContain('lang="es"');
    expect(email.html).toContain(`href="${url}"`);
    expect(email.text).toContain(url);
  });

  const order = {
    number: "SJ-2027-000042",
    cancelled: false,
    lines: [
      { name: "Jabón · 100 g", quantity: 2, amount: 1600, refunded: false },
      { name: "Crema", quantity: 1, amount: 500, refunded: true },
    ],
    subtotal: 2500,
    discount: 400,
    packaging: 300,
    shipping: 790,
    total: 3190,
    refunded: 500,
    shippingName: "Ana Muster",
    address: ["Bahnhofweg 9", "3000 Bern", "CH"],
    email: "ana@example.com",
  };

  it.each<[Locale, string, string]>([
    ["es", "Tu pedido SJ-2027-000042 en Sijôu", "agotado, reembolsado"],
    ["en", "Your order SJ-2027-000042 at Sijôu", "sold out, refunded"],
    ["de", "Deine Bestellung SJ-2027-000042 bei Sijôu", "ausverkauft, erstattet"],
  ])(
    "renders the order confirmation in %s with lines, totals, refund and address (F-033 CA-5, CA-6)",
    async (locale, subject, refundedLabel) => {
      const email = await renderEmail("order-confirmation", { locale, settings, data: order });
      expect(email.subject).toBe(subject);
      expect(email.html).toContain(`lang="${locale}"`);
      expect(email.text).toContain("SJ-2027-000042");
      expect(email.text).toContain("Jabón · 100 g");
      expect(email.text).toContain(refundedLabel);
      expect(email.text).toMatch(/31[.,]90/);
      expect(email.text).toMatch(/5[.,]00/);
      expect(email.text).toContain("Bahnhofweg 9");
      // The plain-text version writes headings in capitals.
      expect(email.html).toContain("Ana Muster");
    },
  );

  it("renders a cancelled order: all refunded, no shipping address (F-033 D-3)", async () => {
    const email = await renderEmail("order-confirmation", {
      locale: "en",
      settings,
      data: { ...order, cancelled: true, refunded: 3190, discount: 0, packaging: 0, shipping: 0 },
    });
    expect(email.subject).toBe("Your order SJ-2027-000042 could not be completed");
    expect(email.text).toContain("refunded the full amount");
    expect(email.text).toContain("free");
    expect(email.text).not.toContain("Bahnhofweg 9");
  });

  it("renders the shop's notice in Spanish, whatever the order's language (F-033 CA-6)", async () => {
    const email = await renderEmail("order-new-admin", { locale: "de", settings, data: order });
    expect(email.subject).toContain("Pedido nuevo SJ-2027-000042");
    expect(email.html).toContain('lang="es"');
    expect(email.text).toContain("ana@example.com");
    expect(email.text).toContain("sin stock, reembolsada");
    expect(email.text).toContain("Enviar a");
    const cancelled = await renderEmail("order-new-admin", {
      locale: "es",
      settings,
      data: { ...order, cancelled: true },
    });
    expect(cancelled.subject).toContain("cancelado");
    expect(cancelled.text).not.toContain("Enviar a");
  });

  it("renders an order email from broken stored data without failing", async () => {
    const email = await renderEmail("order-confirmation", {
      locale: "es",
      settings,
      data: { lines: [null, "x"], address: "none", total: "12" },
    });
    expect(email.subject).toContain("Tu pedido");
  });
});

describe("F-041 order emails", () => {
  const myOrdersUrl =
    "https://shop.example/de/meine-bestellungen/tok_0123456789abcdefghijklmnopqrstuv";
  const photo = "https://cdn.example/soap-192.jpg";
  const shipped = {
    number: "SJ-2026-000041",
    lines: [
      { name: "Reisseife", quantity: 2, image: photo },
      { name: "Feigenkerze", quantity: 1, image: null },
    ],
    carrier: "Die Post",
    trackingNumber: "99.00.123",
    trackingUrl: "https://example.test/track/99.00.123",
    moreToCome: true,
    myOrdersUrl,
  };

  const SHIPPED_SUBJECTS: Record<Locale, string> = {
    es: "Tu pedido SJ-2026-000041 está en camino",
    en: "Your order SJ-2026-000041 is on its way",
    de: "Deine Bestellung SJ-2026-000041 ist unterwegs",
  };

  it.each(Object.entries(SHIPPED_SUBJECTS) as [Locale, string][])(
    "CA-1, CA-3: «en camino» in %s has the lines, the carrier, the tracking and «Mis pedidos»",
    async (locale, subject) => {
      const email = await renderEmail("order-shipped", { locale, settings, data: shipped });
      expect(email.subject).toBe(subject);
      expect(email.html).toContain(`lang="${locale}"`);
      expect(email.text).toContain("2 × Reisseife");
      expect(email.text).toContain("1 × Feigenkerze");
      expect(email.text).toContain("Die Post");
      expect(email.text).toContain("99.00.123");
      expect(email.html).toContain('href="https://example.test/track/99.00.123"');
      expect(email.html).toContain(`href="${myOrdersUrl}"`);
      // No prices and no address in this email.
      expect(email.text).not.toContain("CHF");
    },
  );

  it("CA-7: shows the product's photo beside its line, as decoration, and none without one", async () => {
    const email = await renderEmail("order-shipped", { locale: "de", settings, data: shipped });
    const images = email.html.match(/<img[^>]*>/g) ?? [];
    expect(images).toHaveLength(1);
    expect(images[0]).toContain(`src="${photo}"`);
    expect(images[0]).toContain('alt=""');
    expect(images[0]).toContain('width="96"');
    expect(images[0]).toContain('height="96"');
    expect(email.text).toContain("Der Rest deiner Bestellung");
  });

  it("edge case: without a tracking link only the number; without both, only the carrier", async () => {
    const numberOnly = await renderEmail("order-shipped", {
      locale: "es",
      settings,
      data: { ...shipped, trackingUrl: null, moreToCome: false },
    });
    expect(numberOnly.text).toContain("Número de seguimiento: 99.00.123");
    expect(numberOnly.text).not.toContain("Seguir el envío");
    expect(numberOnly.text).not.toContain("El resto de tu pedido");

    const carrierOnly = await renderEmail("order-shipped", {
      locale: "es",
      settings,
      data: { ...shipped, trackingUrl: null, trackingNumber: null },
    });
    expect(carrierOnly.text).toContain("Transportista: Die Post");
    expect(carrierOnly.text).not.toContain("Número de seguimiento");
  });

  it("never turns a stored value that is not a web address into a link or a photo", async () => {
    const email = await renderEmail("order-shipped", {
      locale: "en",
      settings,
      data: {
        ...shipped,
        trackingUrl: "javascript:alert(1)",
        myOrdersUrl: "javascript:alert(2)",
        lines: [{ name: "Soap", quantity: 1, image: "javascript:alert(3)" }, "broken", null],
      },
    });
    expect(email.html).not.toContain("javascript:");
    expect(email.html).not.toContain("<img");
    expect(email.text).toContain("1 × Soap");
  });

  const DELIVERED: Record<Locale, [string, string]> = {
    es: ["Tu pedido SJ-2026-000041 ha llegado. ¿Qué te ha parecido?", "responder a este email"],
    en: ["Your order SJ-2026-000041 has arrived. How was it?", "reply to this email"],
    de: [
      "Deine Bestellung SJ-2026-000041 ist angekommen. Wie gefällt sie dir?",
      "Antworte einfach",
    ],
  };

  it.each(Object.entries(DELIVERED) as [Locale, [string, string]][])(
    "CA-2, CA-3: the thank-you in %s asks for the opinion as a reply and links «Mis pedidos»",
    async (locale, [subject, ask]) => {
      const email = await renderEmail("order-delivered", {
        locale,
        settings,
        data: { number: "SJ-2026-000041", name: "Ana Muster", myOrdersUrl },
      });
      expect(email.subject).toBe(subject);
      expect(email.text).toContain(ask);
      // The plain-text version writes headings in capitals.
      expect(email.html).toContain("Ana Muster");
      expect(email.html).toContain(`href="${myOrdersUrl}"`);
    },
  );

  it.each([
    ["es", "Es una reserva", "como muy tarde el 1 de abril de 2027"],
    ["en", "This is a reservation", "by 1 April 2027 at the latest"],
    ["de", "Das ist eine Reservierung", "spätestens am 1. April 2027"],
  ] as [Locale, string, string][])(
    "F-060 CA-8: the confirmation of a reservation says so and until when, in %s",
    async (locale, sentence, until) => {
      const line = { name: "Crema", quantity: 1, amount: 500, refunded: false };
      const data = {
        number: "SJ-2026-000042",
        reservation: true,
        lines: [
          { ...line, reservedUntil: "2027-04-01" },
          { ...line, reservedUntil: "someday" },
        ],
      };
      const email = await renderEmail("order-confirmation", { locale, settings, data });
      expect(email.text).toContain(sentence);
      expect(email.text).toContain(until);
      expect(email.text).not.toContain("someday");
      const shop = await renderEmail("order-new-admin", { locale: "es", settings, data });
      expect(shop.subject).toContain("Reserva nueva SJ-2026-000042");
      expect(shop.text).toContain("reservada, como muy tarde el");
    },
  );

  it("F-033 CA-5: the confirmation links what ran out and can be reserved, only to web pages", async () => {
    const line = { name: "Crema", quantity: 1, amount: 500, refunded: true };
    const data = {
      number: "SJ-2026-000042",
      refunded: 1000,
      lines: [
        { ...line, reserveUrl: "https://shop.example/es/productos/crema?v=CR" },
        { ...line, name: "Jabón", reserveUrl: "javascript:alert(1)" },
      ],
    };
    const email = await renderEmail("order-confirmation", { locale: "es", settings, data });
    expect(email.html).toContain("https://shop.example/es/productos/crema?v=CR");
    expect(email.text).toContain("Crema se puede reservar.");
    expect(email.text).not.toContain("Jabón se puede reservar.");
    expect(email.html).not.toContain("javascript:");
  });

  it.each([
    ["es", "Tu reserva SJ-2026-000041 ya está aquí"],
    ["en", "Your reservation SJ-2026-000041 is here"],
    ["de", "Deine Reservierung SJ-2026-000041 ist da"],
  ] as [Locale, string][])(
    "F-060 CA-11: the reservation with its stock, in %s",
    async (locale, subject) => {
      const email = await renderEmail("reservation-ready", {
        locale,
        settings,
        data: { number: "SJ-2026-000041", myOrdersUrl, lines: [{ name: "Soap", quantity: 2 }] },
      });
      expect(email.subject).toBe(subject);
      expect(email.text).toContain("2 × Soap");
      expect(email.html).toContain(`href="${myOrdersUrl}"`);
      const bare = await renderEmail("reservation-ready", { locale, settings, data: {} });
      expect(bare.html).not.toContain("<img");
    },
  );

  it.each([
    ["en", "Your reservation SJ-2026-000041 is delayed: you decide", "by 1 April 2027"],
    ["de", "Deine Reservierung SJ-2026-000041 verzögert sich: du entscheidest", "1. April 2027"],
    ["es", "Tu reserva SJ-2026-000041 se retrasa: tú decides", "1 de abril de 2027"],
  ] as [Locale, string, string][])(
    "F-061 CA-2: the overdue reservation and its two links, in %s",
    async (locale, subject, date) => {
      const [waitUrl, cancelUrl] = ["wait", "cancel"].map(
        (choice) => `https://shop.example/${locale}/r/abc?choice=${choice}`,
      );
      const email = await renderEmail("reservation-overdue", {
        locale,
        settings,
        data: {
          number: "SJ-2026-000041",
          name: "Soap",
          units: 2,
          until: "2027-04-01",
          waitUrl,
          cancelUrl,
        },
      });
      expect(email.subject).toBe(subject);
      expect(email.text).toContain(date);
      expect(email.text).toContain("2 × Soap");
      expect(email.html).toContain(`href="${waitUrl}"`);
      expect(email.html).toContain(`href="${cancelUrl}"`);
      const bare = await renderEmail("reservation-overdue", { locale, settings, data: {} });
      expect(bare.html).not.toContain("?choice=");
    },
  );

  it.each([
    ["en", "A new date for your reservation SJ-2026-000041", "1 May 2027"],
    ["de", "Neues Datum für deine Reservierung SJ-2026-000041", "1. Mai 2027"],
    ["es", "Nueva fecha para tu reserva SJ-2026-000041", "1 de mayo de 2027"],
  ] as [Locale, string, string][])(
    "F-061 CA-5: the new date for who waits, in %s",
    async (locale, subject, date) => {
      const email = await renderEmail("reservation-new-date", {
        locale,
        settings,
        data: {
          number: "SJ-2026-000041",
          name: "Soap",
          units: 1,
          until: "2027-05-01",
          myOrdersUrl,
        },
      });
      expect(email.subject).toBe(subject);
      expect(email.text).toContain(date);
      expect(email.html).toContain(`href="${myOrdersUrl}"`);
    },
  );

  it("the thank-you still reads without a name or a link", async () => {
    const email = await renderEmail("order-delivered", { locale: "en", settings, data: {} });
    expect(email.html).toContain("Your order has arrived");
    expect(email.html).not.toContain("My orders</a>");
  });

  const confirmation = {
    number: "SJ-2026-000041",
    cancelled: false,
    lines: [
      { name: "Reisseife", quantity: 2, amount: 1600, refunded: false, image: photo },
      { name: "Feigenkerze", quantity: 1, amount: 2400, refunded: false },
    ],
    subtotal: 4000,
    discount: 0,
    packaging: 0,
    shipping: 790,
    total: 4790,
    refunded: 0,
    shippingName: "Ana Muster",
    address: ["Bahnhofweg 9", "3000 Bern", "CH"],
    email: "ana@example.com",
    myOrdersUrl,
    adminUrl: "https://shop.example/admin/collections/orders/41",
  };

  it("CA-3, CA-7: the confirmation gains the photos and the «Mis pedidos» link", async () => {
    const email = await renderEmail("order-confirmation", {
      locale: "de",
      settings,
      data: confirmation,
    });
    expect(email.html.match(/<img[^>]*>/g)).toHaveLength(1);
    expect(email.html).toContain(`src="${photo}"`);
    expect(email.html).toContain(`href="${myOrdersUrl}"`);
    expect(email.text).toContain("Meine Bestellungen");
    expect(email.html).not.toContain("/admin/collections/orders");
  });

  it("a confirmation queued before F-041 (no photos, no link) renders as before", async () => {
    const { myOrdersUrl: _link, adminUrl: _admin, ...old } = confirmation;
    const email = await renderEmail("order-confirmation", {
      locale: "es",
      settings,
      data: { ...old, lines: old.lines.map(({ image: _image, ...line }) => line) },
    });
    expect(email.html).not.toContain("<img");
    expect(email.text).not.toContain("Mis pedidos");
    expect(email.text).toContain("2 × Reisseife");
  });

  it("CA-4: the shop's notice links the order in the panel and stays without photos", async () => {
    const email = await renderEmail("order-new-admin", {
      locale: "es",
      settings,
      data: confirmation,
    });
    expect(email.html).toContain('href="https://shop.example/admin/collections/orders/41"');
    expect(email.text).toContain("Abrir el pedido en el panel");
    expect(email.html).not.toContain("<img");
    expect(email.html).not.toContain("meine-bestellungen");
  });
});

describe("F-063 restock email", () => {
  it("CA-4: names the product and variant in the account's language and links its page", async () => {
    const email = await renderEmail("restock", {
      locale: "de",
      settings,
      data: {
        product: "Lavendelseife",
        variant: "100 g",
        url: "https://example.com/de/produkte/lavendelseife?v=LAV-100",
      },
    });
    expect(email.subject).toBe("Lavendelseife ist wieder erhältlich · Sijôu");
    expect(email.text).toContain("Lavendelseife (100 g)");
    expect(email.html).toContain('href="https://example.com/de/produkte/lavendelseife?v=LAV-100"');
  });

  it("reads without a variant and never links a value that is not a web address", async () => {
    const email = await renderEmail("restock", {
      locale: "es",
      settings,
      data: { product: "Jabón", variant: "", url: "javascript:alert(1)" },
    });
    expect(email.text).toContain("Jabón vuelve a estar disponible.");
    expect(email.html).not.toContain("javascript:");
  });
});

describe("F-014 stock digest", () => {
  it("CA-5, CA-6: lists the lots moved to offers, the ones expiring soon and the low stock", async () => {
    const lot = { product: "Crema", sku: "CR-50", lot: "L7", units: 4, expiresAt: "2026-12-29" };
    const email = await renderEmail("stock-digest", {
      locale: "en",
      settings,
      data: {
        day: "2026-12-17",
        offered: [lot],
        expiring: [lot, { ...lot, lot: "L8", units: 2 }],
        lowStock: [{ product: "Jabón", sku: "JB-1", units: 1 }],
        atRisk: [{ number: "SJ-2026-000007", product: "Jabón", units: 2, until: "2026-12-20" }],
        overdue: [{ number: "SJ-2026-000006", product: "Crema", units: 1, until: "2026-12-16" }],
        warningDays: 30,
        reservationDays: 5,
        adminUrl: "https://shop.example/admin",
      },
    });
    // F-061 CA-1, CA-2.
    expect(email.text).toContain("Reservas a 5 días o menos de su fecha máxima (1)");
    expect(email.text).toContain(
      "Pedido SJ-2026-000007 · Jabón: 2 uds., fecha máxima 20 de diciembre de 2026",
    );
    expect(email.text).toContain("hemos preguntado al cliente (1)");
    expect(email.text).toContain("Pedido SJ-2026-000006 · Crema: 1 uds.");
    // In Spanish whatever the locale, like the panel.
    expect(email.subject).toBe("Resumen de stock del 17 de diciembre de 2026");
    expect(email.text).toContain("Han pasado hoy a Ofertas (1)");
    expect(email.text).toContain(
      "Crema · CR-50 · lote L7: 4 uds., caduca el 29 de diciembre de 2026",
    );
    expect(email.text).toContain("Caducan en los próximos 30 días (2)");
    expect(email.text).toContain("Jabón · JB-1: quedan 1 uds.");
    expect(email.html).toContain('href="https://shop.example/admin"');
  });

  it("leaves out empty lists and reads bad data safely", async () => {
    const email = await renderEmail("stock-digest", {
      locale: "es",
      settings,
      data: {
        day: "2026-12-17",
        offered: "nope",
        expiring: [null],
        lowStock: [],
        atRisk: "nope",
        overdue: [null],
        adminUrl: "x",
      },
    });
    expect(email.text).not.toContain("Han pasado hoy");
    expect(email.text).not.toContain("Stock bajo");
    expect(email.text).not.toContain("Reservas");
    expect(email.html).not.toContain('href="x"');
  });
});
