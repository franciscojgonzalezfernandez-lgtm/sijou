import { getTranslations } from "next-intl/server";

import { Link } from "@/components/ui/link";
import type { Locale } from "@/i18n/locales";

const LINKS = {
  register: { href: "/account/register", lead: "noAccount", text: "registerLink" },
  signIn: { href: "/account", lead: "haveAccount", text: "signInLink" },
  forgot: { href: "/account/forgot", lead: null, text: "forgotLink" },
  resend: { href: "/account/verify", lead: null, text: "resendLink" },
} as const;

/** The ways from one account page to the others. */
export async function AccountLinks({
  locale,
  links,
  next = "",
}: {
  locale: Locale;
  links: readonly (keyof typeof LINKS)[];
  /** F-060 CA-4: signing up comes back here too. */
  next?: string;
}) {
  const t = await getTranslations({ locale, namespace: "Account" });
  return (
    <ul className="type-body-sm flex flex-col gap-1">
      {links.map((key) => {
        const link = LINKS[key];
        return (
          <li key={key}>
            {link.lead && <>{t(link.lead)} </>}
            <Link
              variant="nav"
              href={
                key === "register" && next ? { pathname: link.href, query: { next } } : link.href
              }
            >
              {t(link.text)}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
