"use client";

import { useTranslations } from "next-intl";
import { useEffect } from "react";

import { Logo } from "@/components/brand/logo";
import { reportClientError } from "@/components/observability/error-reporter";
import { buttonClasses } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { Link as IntlLink } from "@/i18n/navigation";

/**
 * 500 page (F-020 CA-5). A reduced frame with no database data, so it cannot fail for the same
 * reason as the page: the logo, the message, "Try again", and links home and to search.
 */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useTranslations("Error");
  const common = useTranslations("Common");
  const search = useTranslations("SearchForm");

  useEffect(() => {
    console.error(error);
    // F-005 CA-1: errors caught here never reach the window's error listener.
    reportClientError(error);
  }, [error]);

  return (
    <>
      <header className="border-line border-b">
        <div className="page-gutter mx-auto flex w-full max-w-(--content-max) py-2">
          <IntlLink
            href="/"
            aria-label={common("home")}
            className="text-brand inline-flex min-h-11 items-center px-1"
          >
            <Logo decorative className="h-9 w-auto sm:h-11" />
          </IntlLink>
        </div>
      </header>
      <main
        id="main"
        tabIndex={-1}
        className="page-gutter mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 py-10"
      >
        <h1 className="type-title text-brand">{t("title")}</h1>
        <p className="type-body measure">{t("description")}</p>
        <p>
          <button type="button" onClick={() => retry()} className={buttonClasses()}>
            {t("retry")}
          </button>
        </p>
        <ul className="flex flex-col">
          <li>
            <Link variant="nav" href="/">
              {t("backHome")}
            </Link>
          </li>
          <li>
            <Link variant="nav" href="/search">
              {search("label")}
            </Link>
          </li>
        </ul>
      </main>
      <footer className="border-line bg-surface border-t">
        <p className="page-gutter type-body-sm mx-auto w-full max-w-(--content-max) py-4">Sijôu</p>
      </footer>
    </>
  );
}
