import { getLocale, getTranslations } from "next-intl/server";

import { PageShell } from "@/components/shell/page-shell";
import { SearchForm } from "@/components/shell/search-form";
import { SimpleMain } from "@/components/shell/simple-main";
import { Link } from "@/components/ui/link";
import { fixedPaths } from "@/i18n/paths";

// F-003 edge case and F-020 CA-5: an unknown page answers 404 in its language, inside the shop
// frame, with a way home and a search form.
export default async function NotFound() {
  const locale = await getLocale();
  const t = await getTranslations({ locale, namespace: "NotFound" });
  return (
    <PageShell paths={fixedPaths("/")}>
      <SimpleMain title={t("title")}>
        <p className="type-body measure text-ink-muted">{t("description")}</p>
        <p>
          <Link href="/">{t("backHome")}</Link>
        </p>
        <SearchForm id="not-found-search" locale={locale} label={t("search")} />
      </SimpleMain>
    </PageShell>
  );
}
