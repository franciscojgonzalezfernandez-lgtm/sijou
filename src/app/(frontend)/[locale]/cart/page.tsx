import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { CartContent, type CartNotice } from "@/components/cart/cart-content";
import { PageShell } from "@/components/shell/page-shell";
import { fixedPaths, localeOf } from "@/i18n/paths";

// D-3, constitution IX: the cart must work without JavaScript. A streamed Suspense boundary needs
// an inline script to show its content, so this page has none: it is rendered whole on each
// request (the cart comes from the cookie) and this opts it out of the static-shell check.
export const instant = false;

// The cart is not content: kept out of search engines, its links followed.
export async function generateMetadata({ params }: PageProps<"/[locale]/cart">): Promise<Metadata> {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "Cart" });
  return { title: t("metaTitle"), robots: { index: false, follow: true } };
}

export default async function CartPage({ params, searchParams }: PageProps<"/[locale]/cart">) {
  const locale = await localeOf(params);
  // F-032 CA-1: why «Pagar» came back here.
  const query = await searchParams;
  const notice: CartNotice =
    query.changed !== undefined
      ? "changed"
      : query.payment !== undefined
        ? "paymentUnavailable"
        : null;
  const t = await getTranslations({ locale, namespace: "Cart" });
  return (
    <PageShell paths={fixedPaths("/cart")}>
      <main
        id="main"
        tabIndex={-1}
        className="page-gutter mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 py-10"
      >
        <h1 className="type-title text-brand">{t("title")}</h1>
        <CartContent locale={locale} notice={notice} />
      </main>
    </PageShell>
  );
}
