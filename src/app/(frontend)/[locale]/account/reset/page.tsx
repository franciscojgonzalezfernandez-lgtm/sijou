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
}: PageProps<"/[locale]/account/reset">): Promise<Metadata> {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "Account" });
  return { title: t("resetTitle"), robots: { index: false, follow: false } };
}

/** F-007 CA-3: the reset link lands here; it works once and for an hour. */
export default async function ResetPage({
  params,
  searchParams,
}: PageProps<"/[locale]/account/reset">) {
  const locale = await localeOf(params);
  await connection();
  const { token } = await searchParams;
  const [t, texts] = await Promise.all([
    getTranslations({ locale, namespace: "Account" }),
    accountFormTexts(locale, {
      submit: "savePassword",
      pending: "saving",
      status: { done: "done", expired: "expiredReset" },
      newPassword: true,
    }),
  ]);
  return (
    <PageShell paths={fixedPaths("/account/reset")}>
      <SimpleMain title={t("resetTitle")}>
        {typeof token === "string" ? (
          <>
            <p className="type-body measure">{t("resetIntro")}</p>
            <AccountForm
              kind="resetPassword"
              fields={["password"]}
              hidden={{ locale, token }}
              texts={texts}
              passwordAutoComplete="new-password"
            />
          </>
        ) : (
          <p role="alert" className="border-danger-ink text-danger-ink rounded-md border p-3">
            {t("status.expiredReset")}
          </p>
        )}
        <AccountLinks locale={locale} links={["signIn", "forgot"]} />
      </SimpleMain>
    </PageShell>
  );
}
