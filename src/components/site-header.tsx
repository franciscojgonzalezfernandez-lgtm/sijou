import { getLocale, getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { Logo } from "@/components/brand/logo";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { CartLink } from "@/components/shell/cart-link";
import { DesktopNav } from "@/components/shell/desktop-nav";
import { isCurrent } from "@/components/shell/hrefs";
import { AccountIcon, SearchIcon } from "@/components/shell/icons";
import { MenuTree } from "@/components/shell/menu-tree";
import { MobileMenu } from "@/components/shell/mobile-menu";
import { SearchForm } from "@/components/shell/search-form";
import { FIXED_LINKS, type Menu } from "@/domain/catalog/menu";
import type { LocalizedPaths } from "@/i18n/alternates";
import type { Locale } from "@/i18n/locales";
import { Link } from "@/i18n/navigation";
import { getMenu } from "@/lib/navigation";

/** While the menu loads (only when a collection's date is close): the fixed links. */
const FIXED_ONLY: Menu = { fixed: FIXED_LINKS, categories: [], collections: [], pages: [] };

interface NavProps {
  locale: Locale;
  current: string;
  paths: LocalizedPaths;
}

async function MobileNav({ locale, current, paths, menu }: NavProps & { menu?: Menu }) {
  const t = await getTranslations({ locale, namespace: "Header" });
  return (
    <MobileMenu label={t("menu")} closeLabel={t("closeMenu")}>
      <MenuTree menu={menu ?? (await getMenu(locale))} locale={locale} current={current} />
      <div className="border-line border-t pt-3">
        <LocaleSwitcher paths={paths} />
      </div>
    </MobileMenu>
  );
}

async function BarNav({ locale, current, menu }: Omit<NavProps, "paths"> & { menu?: Menu }) {
  return <DesktopNav menu={menu ?? (await getMenu(locale))} locale={locale} current={current} />;
}

const ICON_LINK =
  "text-ink hover:bg-subtle inline-flex size-11 items-center justify-center rounded-md";

/**
 * Shop header (F-020 CA-1). Tab order: skip link (layout), menu button (phones), logo, search,
 * account, cart, language and, from 1024px, the menu bar with its dropdowns on a row of its own.
 */
export async function SiteHeader({ paths }: { paths: LocalizedPaths }) {
  const locale = await getLocale();
  const current = paths[locale];
  const t = await getTranslations({ locale, namespace: "Header" });
  const common = await getTranslations({ locale, namespace: "Common" });
  return (
    <header className="border-line border-b">
      <div className="page-gutter mx-auto grid w-full max-w-(--content-max) grid-cols-[1fr_auto_1fr] items-center gap-x-2 py-2 lg:flex lg:flex-wrap lg:justify-between lg:gap-x-4">
        <div className="lg:hidden">
          <Suspense
            fallback={
              <MobileNav locale={locale} current={current} paths={paths} menu={FIXED_ONLY} />
            }
          >
            <MobileNav locale={locale} current={current} paths={paths} />
          </Suspense>
        </div>
        <Link
          href="/"
          aria-label={common("home")}
          aria-current={isCurrent(locale, "/", current) ? "page" : undefined}
          className="text-brand inline-flex min-h-11 items-center justify-self-center px-1"
        >
          <Logo decorative className="h-9 w-auto sm:h-11" />
        </Link>
        <div className="flex items-center justify-end gap-x-0.5">
          <Link
            href="/search"
            aria-current={isCurrent(locale, "/search", current) ? "page" : undefined}
            className={`${ICON_LINK} lg:hidden`}
          >
            <SearchIcon />
            <span className="sr-only">{t("search")}</span>
          </Link>
          <div className="mr-1 hidden lg:block">
            <SearchForm id="header-search" locale={locale} compact />
          </div>
          <Link
            href="/account"
            aria-current={isCurrent(locale, "/account", current) ? "page" : undefined}
            className={ICON_LINK}
          >
            <AccountIcon />
            <span className="sr-only">{t("account")}</span>
          </Link>
          <CartLink current={isCurrent(locale, "/cart", current)} />
          <div className="hidden lg:block">
            <LocaleSwitcher paths={paths} />
          </div>
        </div>
        <div className="hidden lg:block lg:basis-full">
          <Suspense fallback={<BarNav locale={locale} current={current} menu={FIXED_ONLY} />}>
            <BarNav locale={locale} current={current} />
          </Suspense>
        </div>
      </div>
    </header>
  );
}
