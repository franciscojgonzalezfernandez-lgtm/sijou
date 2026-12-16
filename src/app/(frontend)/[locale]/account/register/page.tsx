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
}: PageProps<"/[locale]/account/register">): Promise<Metadata> {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "Account" });
  return { title: t("registerTitle"), robots: { index: false, follow: true } };
}

/** F-007 CA-1, CA-2, CA-7: a customer account with email and password (never an admin). */
export default async function RegisterPage({ params }: PageProps<"/[locale]/account/register">) {
  const locale = await localeOf(params);
  const [t, texts] = await Promise.all([
    getTranslations({ locale, namespace: "Account" }),
    accountFormTexts(locale, {
      submit: "register",
      pending: "registering",
      status: { sent: "sentSignUp", limited: "limited", failed: "failed" },
      newPassword: true,
    }),
  ]);
  return (
    <PageShell paths={fixedPaths("/account/register")}>
      <SimpleMain title={t("registerTitle")}>
        <p className="type-body measure">{t("registerIntro")}</p>
        <AccountForm
          kind="signUp"
          fields={["name", "email", "password"]}
          hidden={{ locale }}
          texts={texts}
          passwordAutoComplete="new-password"
        />
        <AccountLinks locale={locale} links={["signIn"]} />
      </SimpleMain>
    </PageShell>
  );
}
