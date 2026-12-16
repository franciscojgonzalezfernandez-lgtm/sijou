import { cacheLife } from "next/cache";
import { getLocale, getTranslations } from "next-intl/server";

import { FooterDrift } from "@/components/breeze/footer-drift";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { isCurrent, pageHref } from "@/components/shell/hrefs";
import { Link } from "@/components/ui/link";
import { byLegalOrder } from "@/domain/pages/legal";
import type { LocalizedPaths } from "@/i18n/alternates";
import { getPageLinks } from "@/lib/pages";
import { getSeason } from "@/lib/season";
import { getSettings } from "@/lib/settings";

/** The copyright year, refreshed daily: reading the clock needs a cache scope on static pages. */
// eslint-disable-next-line @typescript-eslint/require-await -- "use cache" functions must be async
async function currentYear(): Promise<number> {
  "use cache";
  cacheLife("days");
  return new Date().getFullYear();
}

/**
 * Shop footer (F-020 CA-4): contact details from Configuración (F-018), languages and copyright.
 * What the season drops rests on its top edge (F-028 CA-6).
 * Between them, the content pages marked «Mostrar en el pie» (F-050 CA-7); F-053 adds the legal
 * ones the same way.
 */
export async function SiteFooter({
  paths,
  seasonal = true,
}: {
  paths: LocalizedPaths;
  seasonal?: boolean;
}) {
  const locale = await getLocale();
  const [t, settings, year, season, pages] = await Promise.all([
    getTranslations({ locale, namespace: "Footer" }),
    getSettings(),
    currentYear(),
    getSeason(),
    getPageLinks(locale),
  ]);
  const links = pages.filter((page) => page.showInFooter && page.legal === null);
  // F-053 CA-2: the legal pages always, in the law's order, a click away from any page.
  const legal = byLegalOrder(
    pages.flatMap((page) => (page.legal === null ? [] : [{ ...page, legal: page.legal }])),
  );
  return (
    <>
      {seasonal && season && <FooterDrift season={season} />}
      <footer className="border-line bg-surface text-ink border-t">
        <div className="page-gutter mx-auto flex w-full max-w-(--content-max) flex-col gap-6 py-8 md:flex-row md:items-start md:justify-between">
          <section aria-labelledby="footer-contact" className="type-body-sm flex flex-col gap-1">
            <h2 id="footer-contact" className="type-heading text-brand">
              {t("contact")}
            </h2>
            <p>{settings.storeName}</p>
            {settings.impressumAddress && (
              <address className="whitespace-pre-line not-italic">
                {settings.impressumAddress}
              </address>
            )}
            <p>
              <Link variant="nav" href="/contact">
                {t("contactForm")}
              </Link>
            </p>
            {settings.contactEmail && (
              <p>
                <a
                  href={`mailto:${settings.contactEmail}`}
                  className="text-accent-ink inline-flex min-h-11 items-center underline underline-offset-4"
                >
                  {settings.contactEmail}
                </a>
              </p>
            )}
          </section>
          {links.length > 0 && (
            <nav aria-labelledby="footer-pages" className="type-body-sm flex flex-col gap-1">
              <h2 id="footer-pages" className="type-heading text-brand">
                {t("pages")}
              </h2>
              <ul className="flex flex-col">
                {links.map((page) => (
                  <li key={page.id}>
                    <Link
                      variant="nav"
                      href={pageHref(page.slug)}
                      current={isCurrent(locale, pageHref(page.slug), paths[locale])}
                    >
                      {page.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          {legal.length > 0 && (
            <nav aria-labelledby="footer-legal" className="type-body-sm flex flex-col gap-1">
              <h2 id="footer-legal" className="type-heading text-brand">
                {t("legal")}
              </h2>
              <ul className="flex flex-col">
                {legal.map((page) => (
                  <li key={page.id}>
                    <Link
                      variant="nav"
                      href={pageHref(page.slug)}
                      current={isCurrent(locale, pageHref(page.slug), paths[locale])}
                    >
                      {page.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          <LocaleSwitcher paths={paths} />
        </div>
        <div className="border-line border-t">
          <p className="page-gutter type-body-sm mx-auto w-full max-w-(--content-max) py-4">
            {t("copyright", { year, name: settings.storeName })}
          </p>
        </div>
      </footer>
    </>
  );
}
