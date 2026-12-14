import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageShell } from "@/components/shell/page-shell";
import { SimpleMain } from "@/components/shell/simple-main";
import { Link } from "@/components/ui/link";
import { buildAlternates } from "@/i18n/alternates";
import { fixedPaths, localeOf } from "@/i18n/paths";
import { pageTitle } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/offers">): Promise<Metadata> {
  const locale = await localeOf(params);
  const t = await getTranslations({ locale, namespace: "Offers" });
  return {
    title: await pageTitle(locale, t("title")),
    alternates: buildAlternates(locale, fixedPaths("/offers")),
  };
}

/** «Ofertas» (F-020 D-1): empty until F-014 marks products near their expiry. */
export default async function OffersPage({ params }: PageProps<"/[locale]/offers">) {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "Offers" });
  return (
    <PageShell paths={fixedPaths("/offers")}>
      <SimpleMain title={t("title")}>
        <p className="type-body measure">{t("empty")}</p>
        <p>
          <Link href="/products">{t("browse")}</Link>
        </p>
      </SimpleMain>
    </PageShell>
  );
}
