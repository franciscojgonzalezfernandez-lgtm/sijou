import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageShell } from "@/components/shell/page-shell";
import { TaxonomyPage } from "@/components/taxonomy-page";
import { buildAlternates } from "@/i18n/alternates";
import { fixedPaths, localeOf } from "@/i18n/paths";
import { getAllProducts } from "@/lib/navigation";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/products">): Promise<Metadata> {
  const locale = await localeOf(params);
  const t = await getTranslations({ locale, namespace: "AllProducts" });
  return { title: t("title"), alternates: buildAlternates(locale, fixedPaths("/products")) };
}

/** «Todos los productos» (F-020 D-1): every published product. F-021 adds the grid and sorting. */
export default async function AllProductsPage({ params }: PageProps<"/[locale]/products">) {
  const locale = await localeOf(params);
  const [t, products] = await Promise.all([
    getTranslations({ locale, namespace: "AllProducts" }),
    getAllProducts(locale),
  ]);
  return (
    <PageShell paths={fixedPaths("/products")}>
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
