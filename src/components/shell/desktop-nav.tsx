import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { Link } from "@/components/ui/link";
import type { Menu, MenuCategory } from "@/domain/catalog/menu";
import type { Locale } from "@/i18n/locales";

import { categoryHref, collectionHref, fixedHref, isCurrent, pageHref } from "./hrefs";
import { ChevronIcon } from "./icons";

interface Props {
  menu: Menu;
  locale: Locale;
  current: string;
}

const ITEM =
  "text-ink hover:bg-subtle inline-flex min-h-11 items-center gap-1 rounded-md px-3 font-sans text-sm font-medium";

/**
 * A root with subcategories opens a panel on the Popover API (`popover="auto"`): Esc, a click
 * outside or opening another one closes it, and focus goes back to its button. No script of ours.
 */
function Dropdown({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <>
      <button type="button" popoverTarget={id} className={`${ITEM} nav-trigger`}>
        {label}
        <ChevronIcon />
      </button>
      <div
        id={id}
        popover="auto"
        className="nav-popover bg-raised text-ink shadow-overlay border-line w-max max-w-[min(40rem,calc(100vw-2rem))] rounded-lg border p-4"
      >
        {children}
      </div>
    </>
  );
}

function Links({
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
            className="w-full px-2"
          >
            {category.name}
          </Link>
          {category.children.length > 0 && (
            <div className="border-line ml-2 border-l pl-2">
              <Links items={category.children} locale={locale} current={current} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Desktop menu bar (F-020 CA-3): fixed links, each root category, then the menu collections. */
export async function DesktopNav({ menu, locale, current }: Props) {
  const t = await getTranslations({ locale, namespace: "Menu" });
  const h = await getTranslations({ locale, namespace: "Header" });
  return (
    <nav aria-label={h("nav")}>
      <ul className="-ml-3 flex flex-wrap items-center gap-x-1">
        {menu.fixed.map((link) => (
          <li key={link}>
            <Link
              variant="nav"
              href={fixedHref(link)}
              current={isCurrent(locale, fixedHref(link), current)}
              className={ITEM}
            >
              {t(link)}
            </Link>
          </li>
        ))}
        {menu.categories.map((root) => (
          <li key={root.id}>
            {root.children.length === 0 ? (
              <Link
                variant="nav"
                href={categoryHref(root)}
                current={isCurrent(locale, categoryHref(root), current)}
                className={ITEM}
              >
                {root.name}
              </Link>
            ) : (
              <Dropdown id={`menu-category-${root.id}`} label={root.name}>
                <Link
                  variant="nav"
                  href={categoryHref(root)}
                  current={isCurrent(locale, categoryHref(root), current)}
                  className="w-full px-2 font-medium"
                >
                  {h("allOf", { name: root.name })}
                </Link>
                <Links items={root.children} locale={locale} current={current} />
              </Dropdown>
            )}
          </li>
        ))}
        {menu.collections.length > 0 && (
          <li>
            <Dropdown id="menu-collections-panel" label={h("collections")}>
              <ul className="flex flex-col">
                {menu.collections.map((collection) => (
                  <li key={collection.id}>
                    <Link
                      variant="nav"
                      href={collectionHref(collection.slug)}
                      current={isCurrent(locale, collectionHref(collection.slug), current)}
                      className="w-full px-2"
                    >
                      {collection.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </Dropdown>
          </li>
        )}
        {menu.pages.map((page) => (
          <li key={page.id}>
            <Link
              variant="nav"
              href={pageHref(page.slug)}
              current={isCurrent(locale, pageHref(page.slug), current)}
              className={ITEM}
            >
              {page.name}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
