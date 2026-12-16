import type { Metadata } from "next";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";

import { ContactForm, type ContactTexts } from "@/components/contact/contact-form";
import { JsonLd } from "@/components/seo/json-ld";
import { PageShell } from "@/components/shell/page-shell";
import { FIELDS, SUBJECTS } from "@/domain/contact/form";
import { createStamp } from "@/domain/contact/spam";
import { serverEnv } from "@/env";
import { buildAlternates } from "@/i18n/alternates";
import { fixedPaths, localeOf } from "@/i18n/paths";
import { getSettings } from "@/lib/settings";
import { absoluteUrl, pageTitle } from "@/lib/seo";

// Plan D-1: the form carries a stamp signed when the page is served, so the page is rendered
// on each request. Without a streamed boundary it also works without JavaScript.
export const instant = false;

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/contact">): Promise<Metadata> {
  const locale = await localeOf(params);
  const t = await getTranslations({ locale, namespace: "Contact" });
  return {
    title: await pageTitle(locale, t("metaTitle")),
    description: t("metaDescription"),
    alternates: buildAlternates(locale, fixedPaths("/contact")),
  };
}

/** F-052 CA-1: the shop's email and the contact form. */
export default async function ContactPage({ params }: PageProps<"/[locale]/contact">) {
  const locale = await localeOf(params);
  await connection();
  const [t, settings] = await Promise.all([
    getTranslations({ locale, namespace: "Contact" }),
    getSettings(),
  ]);
  const paths = fixedPaths("/contact");
  const texts: ContactTexts = {
    labels: Object.fromEntries(FIELDS.map((field) => [field, t(field)])) as ContactTexts["labels"],
    chooseSubject: t("chooseSubject"),
    subjects: Object.fromEntries(
      SUBJECTS.map((subject) => [subject, t(`subjects.${subject}`)]),
    ) as ContactTexts["subjects"],
    honeypot: t("honeypot"),
    privacy: t("privacy"),
    send: t("send"),
    sending: t("sending"),
    sent: t("sent"),
    limited: t("limited"),
    failed: t("failed"),
    errorSummary: Object.fromEntries(
      FIELDS.map((_, index) => [index + 1, t("errorSummary", { count: index + 1 })]),
    ),
    errors: {
      required: t("errors.required"),
      invalid: t("errors.invalid"),
      tooLong: t("errors.tooLong"),
      tooShort: t("errors.tooShort"),
    },
  };
  return (
    <PageShell paths={paths}>
      <main
        id="main"
        tabIndex={-1}
        className="page-gutter mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 py-10"
      >
        <JsonLd
          data={{
            "@context": "https://schema.org",
            "@type": "ContactPage",
            name: t("title"),
            url: absoluteUrl(paths[locale]),
          }}
        />
        <h1 className="type-title text-brand">{t("title")}</h1>
        <p className="type-body">{t("intro")}</p>
        {settings.contactEmail && (
          <p className="type-body">
            {t.rich("emailUs", {
              email: settings.contactEmail,
              link: (chunks) => (
                <a
                  href={`mailto:${settings.contactEmail}`}
                  className="text-accent-ink underline underline-offset-4"
                >
                  {chunks}
                </a>
              ),
            })}
          </p>
        )}
        <ContactForm
          locale={locale}
          texts={texts}
          stamp={createStamp(serverEnv().PAYLOAD_SECRET, new Date())}
        />
      </main>
    </PageShell>
  );
}
