import { getTranslations } from "next-intl/server";

import { buttonClasses } from "@/components/ui/button";
import type { Locale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";

import { SearchIcon } from "./icons";
import { SearchCombobox } from "./search-combobox";

interface Props {
  id: string;
  locale: Locale;
  /** Header: the label is for screen readers only and the button is an icon. */
  compact?: boolean;
  label?: string;
  defaultValue?: string;
}

/**
 * A plain GET form to the search page (F-020 CA-1): works without JavaScript. With it, the field
 * suggests products while typing (F-023 CA-5).
 */
export async function SearchForm({ id, locale, compact = false, label, defaultValue }: Props) {
  const t = await getTranslations({ locale, namespace: "SearchForm" });
  return (
    <form
      role="search"
      action={getPathname({ locale, href: "/search" })}
      method="get"
      className={compact ? "flex items-center" : "flex flex-wrap items-end gap-2"}
    >
      <div className={compact ? "contents" : "flex min-w-0 flex-1 flex-col gap-1"}>
        <label htmlFor={id} className={compact ? "sr-only" : "type-label text-ink"}>
          {label ?? t("label")}
        </label>
        <SearchCombobox
          id={id}
          locale={locale}
          defaultValue={defaultValue}
          className={
            compact
              ? "border-control bg-raised text-ink min-h-11 w-44 rounded-l-md border px-3 font-sans text-sm xl:w-56"
              : "border-control bg-raised text-ink min-h-11 w-full rounded-md border px-3 font-sans text-base"
          }
        />
      </div>
      {compact ? (
        <button
          type="submit"
          className="bg-accent text-on-accent hover:bg-accent-hover inline-flex size-11 items-center justify-center rounded-r-md"
        >
          <SearchIcon />
          <span className="sr-only">{t("submit")}</span>
        </button>
      ) : (
        <button type="submit" className={buttonClasses("primary")}>
          {t("submit")}
        </button>
      )}
    </form>
  );
}
