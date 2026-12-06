import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { observabilityTestEnabled } from "@/domain/observability/config";
import { defaultLocale, isLocale } from "@/i18n/locales";

import { ClientErrorButtons } from "./client-error-buttons";

// F-005 plan D-4: internal page that fails in the browser on purpose, for the observability E2E.
// It exists only with OBSERVABILITY_TEST=on and never in production. Not indexed.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function ClientErrorTestPage({
  params,
}: PageProps<"/[locale]/catalog/client-error">) {
  if (!observabilityTestEnabled(process.env)) notFound();
  const { locale } = await params;
  const t = await getTranslations({
    locale: isLocale(locale) ? locale : defaultLocale,
    namespace: "Catalog",
  });
  return (
    <main
      id="main"
      tabIndex={-1}
      className="page-gutter mx-auto flex w-full flex-1 flex-col gap-6 py-10"
    >
      <h1 className="type-title text-brand">{t("clientErrorTitle")}</h1>
      <ClientErrorButtons
        handlerLabel={t("clientErrorHandler")}
        renderLabel={t("clientErrorRender")}
      />
    </main>
  );
}
