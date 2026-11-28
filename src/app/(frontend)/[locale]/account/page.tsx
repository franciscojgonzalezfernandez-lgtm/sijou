import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageShell } from "@/components/shell/page-shell";
import { SimpleMain } from "@/components/shell/simple-main";
import { fixedPaths, localeOf } from "@/i18n/paths";

// F-020 D-4: placeholder until F-007/F-034, kept out of search engines.
export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account">): Promise<Metadata> {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "Account" });
  return { title: t("metaTitle"), robots: { index: false, follow: true } };
}

export default async function AccountPage({ params }: PageProps<"/[locale]/account">) {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "Account" });
  return (
    <PageShell paths={fixedPaths("/account")}>
      <SimpleMain title={t("title")}>
        <p className="type-body measure">{t("soon")}</p>
      </SimpleMain>
    </PageShell>
  );
}
