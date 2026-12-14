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
});
