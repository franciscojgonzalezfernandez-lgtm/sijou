import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageShell } from "@/components/shell/page-shell";
import { TaxonomyPage } from "@/components/taxonomy-page";
import { buildAlternates } from "@/i18n/alternates";
import { fixedPaths, localeOf } from "@/i18n/paths";
import { getFeaturedProducts } from "@/lib/navigation";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/featured">): Promise<Metadata> {
  const locale = await localeOf(params);
  const t = await getTranslations({ locale, namespace: "Featured" });
  return { title: t("title"), alternates: buildAlternates(locale, fixedPaths("/featured")) };
}

/** «Destacados» (F-020 D-1): the collection chosen in Configuración. */
export default async function FeaturedPage({ params }: PageProps<"/[locale]/featured">) {
  const locale = await localeOf(params);
  const [t, products] = await Promise.all([
    getTranslations({ locale, namespace: "Featured" }),
    getFeaturedProducts(locale),
  ]);
  return (
    <PageShell paths={fixedPaths("/featured")}>
      <TaxonomyPage
        name={t("title")}
        image={null}
        description={null}
        products={products}
        labels={{ products: t("title"), empty: t("empty") }}
        hideProductsHeading
      />
    </PageShell>
  );
}
