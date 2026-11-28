import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageShell } from "@/components/shell/page-shell";
import { SimpleMain } from "@/components/shell/simple-main";
import { Link } from "@/components/ui/link";
import { fixedPaths, localeOf } from "@/i18n/paths";

// F-020 D-4: placeholder until F-030, kept out of search engines.
export async function generateMetadata({ params }: PageProps<"/[locale]/cart">): Promise<Metadata> {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "Cart" });
  return { title: t("metaTitle"), robots: { index: false, follow: true } };
}

export default async function CartPage({ params }: PageProps<"/[locale]/cart">) {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "Cart" });
  return (
    <PageShell paths={fixedPaths("/cart")}>
      <SimpleMain title={t("title")}>
        <p className="type-body measure">{t("empty")}</p>
        <p>
          <Link href="/products">{t("browse")}</Link>
        </p>
      </SimpleMain>
    </PageShell>
  );
}
