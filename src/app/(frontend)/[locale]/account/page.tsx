import type { Metadata } from "next";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";

import { AccountForm } from "@/components/account/account-form";
import { AccountLinks } from "@/components/account/account-links";
import { accountFormTexts } from "@/components/account/texts";
import { PageShell } from "@/components/shell/page-shell";
import { SimpleMain } from "@/components/shell/simple-main";
import { Button } from "@/components/ui/button";
import { safeNext } from "@/domain/auth/auth";
import { fixedPaths, localeOf } from "@/i18n/paths";
import { signOut } from "@/lib/account-actions";
import { currentCustomer } from "@/lib/auth/customer";

// The page depends on the session: rendered on each request, without a streamed boundary, so
// its forms work without JavaScript.
export const instant = false;

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account">): Promise<Metadata> {
  const t = await getTranslations({ locale: await localeOf(params), namespace: "Account" });
  return { title: t("metaTitle"), robots: { index: false, follow: true } };
}

/** F-007: signed out, the sign-in form; signed in, who you are and how to sign out (CA-9). */
export default async function AccountPage({
  params,
  searchParams,
}: PageProps<"/[locale]/account">) {
  const locale = await localeOf(params);
  await connection();
  const [t, customer, query] = await Promise.all([
    getTranslations({ locale, namespace: "Account" }),
    currentCustomer(),
    searchParams,
  ]);

  if (customer) {
    return (
      <PageShell paths={fixedPaths("/account")}>
        <SimpleMain title={t("title")}>
          {query.verified === "1" && (
            <p role="status" className="border-accent rounded-md border p-3">
              {t("status.verified")}
            </p>
          )}
          {customer.name && <p className="type-body">{t("hello", { name: customer.name })}</p>}
          <p className="type-body">{t("signedInAs", { email: customer.email })}</p>
          <p className="type-body text-ink-muted">{t("ordersSoon")}</p>
          <form action={signOut}>
            <input type="hidden" name="locale" value={locale} />
            <Button type="submit" variant="secondary">
              {t("signOut")}
            </Button>
          </form>
        </SimpleMain>
      </PageShell>
    );
  }

  const texts = await accountFormTexts(locale, {
    submit: "signIn",
    pending: "signingIn",
    status: { wrong: "wrong", limited: "limited", unverified: "unverified" },
  });
  return (
    <PageShell paths={fixedPaths("/account")}>
      <SimpleMain title={t("title")}>
        <h2 className="type-heading text-brand">{t("signInTitle")}</h2>
        <AccountForm
          kind="signIn"
          fields={["email", "password"]}
          hidden={{ locale, next: safeNext(query.next, "") }}
          texts={texts}
        />
        <AccountLinks locale={locale} links={["register", "forgot", "resend"]} />
      </SimpleMain>
    </PageShell>
  );
}
