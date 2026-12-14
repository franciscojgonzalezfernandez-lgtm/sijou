import { getTranslations } from "next-intl/server";

import { buttonClasses } from "@/components/ui/button";
import type { Locale } from "@/i18n/locales";

/** F-024 CA-4: says the page shows a draft and offers the way out (a POST, as Next advises). */
export async function PreviewNotice({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale, namespace: "Home" });
  return (
    <div
      role="status"
      className="bg-warning-soft text-ink border-line sticky top-0 z-10 border-b"
      data-preview="on"
    >
      <form
        method="post"
        action="/api/home-preview/exit"
        className="page-gutter mx-auto flex w-full max-w-(--content-max) flex-wrap items-center justify-between gap-2 py-2"
      >
        <p className="type-body-sm">{t("previewNotice")}</p>
        <input type="hidden" name="locale" value={locale} />
        <button type="submit" className={buttonClasses("secondary")}>
          {t("previewExit")}
        </button>
      </form>
    </div>
  );
}
