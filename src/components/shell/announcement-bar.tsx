import { getLocale, getTranslations } from "next-intl/server";

import { HomeAnchor } from "@/components/home/home-sections";
import { getAnnouncement } from "@/lib/home";

/**
 * The announcement bar above the header on every page (F-024 CA-3, HU-2): server-rendered, shown
 * only while active and inside its dates. High contrast text; the link, if any, is the text.
 */
export async function AnnouncementBar() {
  const locale = await getLocale();
  const bar = await getAnnouncement(locale);
  if (!bar) return null;
  const t = await getTranslations({ locale, namespace: "Home" });
  const className = "underline decoration-1 underline-offset-4 hover:decoration-2";
  return (
    <aside aria-label={t("announcement")} className="bg-accent-soft text-ink border-line border-b">
      <p className="page-gutter type-body-sm mx-auto flex min-h-11 w-full max-w-(--content-max) items-center justify-center py-2 text-center">
        {bar.link ? (
          <HomeAnchor link={{ label: bar.text, target: bar.link }} className={className} />
        ) : (
          bar.text
        )}
      </p>
    </aside>
  );
}
