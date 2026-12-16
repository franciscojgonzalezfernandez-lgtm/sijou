import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AccountForm } from "@/components/account/account-form";
import { AccountLinks } from "@/components/account/account-links";
import { accountFormTexts } from "@/components/account/texts";
import { PageShell } from "@/components/shell/page-shell";
import { SimpleMain } from "@/components/shell/simple-main";
import { fixedPaths, localeOf } from "@/i18n/paths";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account/forgot">): Promise<Metadata> {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "Account" });
  return { title: t("forgotTitle"), robots: { index: false, follow: true } };
}

/** F-007 CA-3, D-5: ask for a reset link; the answer never says whether the account exists. */
export default async function ForgotPage({ params }: PageProps<"/[locale]/account/forgot">) {
  const locale = await localeOf(params);
  const [t, texts] = await Promise.all([
    getTranslations({ locale, namespace: "Account" }),
    accountFormTexts(locale, {
      submit: "sendLink",
      pending: "sending",
      status: { sent: "sentLink", limited: "limited" },
    }),
  ]);
  return (
    <PageShell paths={fixedPaths("/account/forgot")}>
      <SimpleMain title={t("forgotTitle")}>
        <p className="type-body measure">{t("forgotIntro")}</p>
        <AccountForm kind="requestReset" fields={["email"]} hidden={{ locale }} texts={texts} />
        <AccountLinks locale={locale} links={["signIn"]} />
      </SimpleMain>
    </PageShell>
  );
}
