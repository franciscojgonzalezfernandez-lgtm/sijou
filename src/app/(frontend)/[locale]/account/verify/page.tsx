import type { Metadata } from "next";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";

import { AccountForm } from "@/components/account/account-form";
import { AccountLinks } from "@/components/account/account-links";
import { accountFormTexts } from "@/components/account/texts";
import { PageShell } from "@/components/shell/page-shell";
import { SimpleMain } from "@/components/shell/simple-main";
import { fixedPaths, localeOf } from "@/i18n/paths";

// The link's token is read from the address: rendered on each request, without JavaScript too.
export const instant = false;

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account/verify">): Promise<Metadata> {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "Account" });
  return { title: t("verifyTitle"), robots: { index: false, follow: false } };
}

/**
 * F-007 CA-2 (changed 21-12-2026, F-070 H-12): the link of the sign-up email lands here and the
 * person chooses the password; that creates the account, confirmed, and signs them in. Opening
 * the link uses nothing up (a mail scanner may open it). Without a link, or with an expired or
 * used one, the page offers a new link.
 */
export default async function VerifyPage({
  params,
  searchParams,
}: PageProps<"/[locale]/account/verify">) {
  const locale = await localeOf(params);
  await connection();
  const { token } = await searchParams;
  const [t, create, resend] = await Promise.all([
    getTranslations({ locale, namespace: "Account" }),
    accountFormTexts(locale, {
      submit: "createAccount",
      pending: "registering",
      status: { expired: "expiredVerify", exists: "exists" },
      newPassword: true,
    }),
    accountFormTexts(locale, {
      submit: "resend",
      pending: "sending",
      status: { sent: "sentSignUp", limited: "limited" },
    }),
  ]);
  return (
    <PageShell paths={fixedPaths("/account/verify")}>
      <SimpleMain title={typeof token === "string" ? t("verifyTitle") : t("resendTitle")}>
        {typeof token === "string" && (
          <>
            <p className="type-body measure">{t("verifyIntro")}</p>
            <AccountForm
              kind="createAccount"
              fields={["password"]}
              hidden={{ locale, token }}
              texts={create}
              passwordAutoComplete="new-password"
            />
            <h2 className="type-heading text-brand">{t("resendTitle")}</h2>
          </>
        )}
        <AccountForm kind="signUp" fields={["email"]} hidden={{ locale }} texts={resend} />
        <AccountLinks locale={locale} links={["signIn"]} />
      </SimpleMain>
    </PageShell>
  );
}
