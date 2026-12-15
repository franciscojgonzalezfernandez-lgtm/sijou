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
      expect(email.text).toContain("Ana Muster");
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
