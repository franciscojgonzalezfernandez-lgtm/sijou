import { cacheLife } from "next/cache";
import { getLocale, getTranslations } from "next-intl/server";

import { FooterDrift } from "@/components/breeze/footer-drift";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { Link } from "@/components/ui/link";
import type { LocalizedPaths } from "@/i18n/alternates";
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
 * F-050 and F-053 add the CMS and legal page links (D-3).
 */
export async function SiteFooter({
  paths,
  seasonal = true,
}: {
  paths: LocalizedPaths;
  seasonal?: boolean;
}) {
  const locale = await getLocale();
  const [t, settings, year, season] = await Promise.all([
    getTranslations({ locale, namespace: "Footer" }),
    getSettings(),
    currentYear(),
    getSeason(),
  ]);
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
