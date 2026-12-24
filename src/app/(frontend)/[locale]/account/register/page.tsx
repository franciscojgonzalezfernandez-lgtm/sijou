import type { Metadata } from "next";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";

import { AccountForm } from "@/components/account/account-form";
import { AccountLinks } from "@/components/account/account-links";
import { accountFormTexts } from "@/components/account/texts";
import { PageShell } from "@/components/shell/page-shell";
import { SimpleMain } from "@/components/shell/simple-main";
import { safeNext } from "@/domain/auth/auth";
import { fixedPaths, localeOf } from "@/i18n/paths";

// Where to go back to is read from the address: rendered on each request, without JavaScript too.
export const instant = false;

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account/register">): Promise<Metadata> {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "Account" });
  return { title: t("registerTitle"), robots: { index: false, follow: true } };
}

/**
 * F-007 CA-1, CA-2, CA-7: a customer account (never an admin). The name and the email here; the
 * password from the email's link (F-070 H-12).
 */
export default async function RegisterPage({
  params,
  searchParams,
}: PageProps<"/[locale]/account/register">) {
  const locale = await localeOf(params);
  await connection();
  const next = safeNext((await searchParams).next, "");
  const [t, texts] = await Promise.all([
    getTranslations({ locale, namespace: "Account" }),
    accountFormTexts(locale, {
      submit: "register",
      pending: "registering",
      status: { sent: "sentSignUp", limited: "limited" },
    }),
  ]);
  return (
    <PageShell paths={fixedPaths("/account/register")}>
      <SimpleMain title={t("registerTitle")}>
        <p className="type-body measure">{t("registerIntro")}</p>
        <AccountForm
          kind="signUp"
          fields={["name", "email"]}
          hidden={{ locale, next }}
          texts={texts}
        />
        <AccountLinks locale={locale} links={["signIn"]} />
      </SimpleMain>
    </PageShell>
  );
}
