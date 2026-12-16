import { getTranslations } from "next-intl/server";

import { Link } from "@/components/ui/link";
import type { Locale } from "@/i18n/locales";
import { getLegalLinks, type StorePage } from "@/lib/pages";
import { getSettings } from "@/lib/settings";

import { pageHref } from "../shell/hrefs";

/** F-053 CA-4: which version of a legal text this is, and since when it applies. */
export async function LegalVersion({
  legal,
  locale,
}: {
  legal: NonNullable<StorePage["legal"]>;
  locale: Locale;
}) {
  const t = await getTranslations({ locale, namespace: "Pages" });
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(`${legal.date}T00:00:00Z`),
  );
  return (
    <p className="type-body-sm text-muted">
      {t("legalVersion", { version: legal.version })} ·{" "}
      <time dateTime={legal.date}>{t("legalSince", { date })}</time>
    </p>
  );
}

/** The Impressum's shop details come from Configuración (F-018), never typed twice. */
export async function ImpressumDetails({ locale }: { locale: Locale }) {
  const [t, settings] = await Promise.all([
    getTranslations({ locale, namespace: "Pages" }),
    getSettings(),
  ]);
  return (
    <section aria-labelledby="impressum-details" className="type-body flex flex-col gap-1">
      <h2 id="impressum-details" className="type-subtitle text-brand">
        {t("impressumTitle")}
      </h2>
      <p>{settings.storeName}</p>
      {settings.impressumAddress && (
        <address className="whitespace-pre-line not-italic">{settings.impressumAddress}</address>
      )}
      {settings.contactEmail && (
        <p>
          {t("impressumEmail")}{" "}
          <a
            href={`mailto:${settings.contactEmail}`}
            className="text-accent-ink underline underline-offset-4"
          >
            {settings.contactEmail}
          </a>
        </p>
      )}
    </section>
  );
}

/** F-053 CA-3: the terms and the privacy policy, linked before paying. No checkbox. */
export async function CheckoutLegalNotice({ locale }: { locale: Locale }) {
  const [t, legal] = await Promise.all([
    getTranslations({ locale, namespace: "Checkout" }),
    getLegalLinks(locale),
  ]);
  const terms = legal.find((page) => page.legal === "terms");
  const privacy = legal.find((page) => page.legal === "privacy");
  if (!terms || !privacy) return null;
  return (
    <p data-legal-notice className="type-body-sm">
      {t.rich("legalNotice", {
        terms: (chunks) => <Link href={pageHref(terms.slug)}>{chunks}</Link>,
        privacy: (chunks) => <Link href={pageHref(privacy.slug)}>{chunks}</Link>,
      })}
    </p>
  );
}
