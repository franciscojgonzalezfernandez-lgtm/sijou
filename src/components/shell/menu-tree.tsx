import { getTranslations } from "next-intl/server";

import { Link } from "@/components/ui/link";
import type { Menu, MenuCategory } from "@/domain/catalog/menu";
import type { Locale } from "@/i18n/locales";

import { categoryHref, collectionHref, fixedHref, isCurrent, pageHref } from "./hrefs";

interface Props {
  menu: Menu;
  locale: Locale;
  current: string;
}

function Branch({
  items,
  locale,
  current,
}: {
  items: MenuCategory[];
  locale: Locale;
  current: string;
}) {
  return (
    <ul className="flex flex-col">
      {items.map((category) => (
        <li key={category.id}>
          <Link
            variant="nav"
            href={categoryHref(category)}
            current={isCurrent(locale, categoryHref(category), current)}
            className="w-full"
          >
            {category.name}
          </Link>
          {category.children.length > 0 && (
            <div className="border-line ml-2 border-l pl-3">
              <Branch items={category.children} locale={locale} current={current} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * The whole menu as nested lists, every level open (F-020 HU-1): any category is two taps away
 * on a phone (open the menu, tap it).
 */
export async function MenuTree({ menu, locale, current }: Props) {
  const t = await getTranslations({ locale, namespace: "Menu" });
  const h = await getTranslations({ locale, namespace: "Header" });
  return (
    <nav aria-label={h("nav")} className="flex flex-col gap-4">
      <ul className="flex flex-col">
        {menu.fixed.map((link) => (
          <li key={link}>
            <Link
              variant="nav"
              href={fixedHref(link)}
              current={isCurrent(locale, fixedHref(link), current)}
              className="w-full font-medium"
            >
              {t(link)}
            </Link>
          </li>
        ))}
      </ul>
      {menu.categories.length > 0 && (
        <div className="border-line border-t pt-3">
          <Branch items={menu.categories} locale={locale} current={current} />
        </div>
      )}
      {menu.collections.length > 0 && (
        <section aria-labelledby="menu-collections" className="border-line border-t pt-3">
          <h3 id="menu-collections" className="type-label text-ink-muted">
            {h("collections")}
          </h3>
          <ul className="flex flex-col">
            {menu.collections.map((collection) => (
              <li key={collection.id}>
                <Link
                  variant="nav"
                  href={collectionHref(collection.slug)}
                  current={isCurrent(locale, collectionHref(collection.slug), current)}
                  className="w-full"
                >
                  {collection.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {menu.pages.length > 0 && (
        <ul className="border-line flex flex-col border-t pt-3">
          {menu.pages.map((page) => (
            <li key={page.id}>
              <Link
                variant="nav"
                href={pageHref(page.slug)}
                current={isCurrent(locale, pageHref(page.slug), current)}
                className="w-full"
              >
                {page.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
