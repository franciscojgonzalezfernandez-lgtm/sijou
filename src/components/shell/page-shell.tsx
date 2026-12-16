import { type ReactNode, Suspense } from "react";

import { AnnouncementBar } from "@/components/shell/announcement-bar";
import { SeasonLayer } from "@/components/shell/season-layer";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import type { LocalizedPaths } from "@/i18n/alternates";

/**
 * The shop frame (F-020): header, the page's own `<main id="main">` and footer. Each page passes
 * its URL in every language, which the language switchers and `aria-current` need. Above it, the
 * announcement bar (F-024); behind it all, the "Brisa" motion (F-027) of the
 * season chosen in the admin (F-028).
 */
export function PageShell({
  paths,
  children,
  seasonal = true,
}: {
  paths: LocalizedPaths;
  children: ReactNode;
  /** False on pages that are not part of the shop's journey (the component catalogue). */
  seasonal?: boolean;
}) {
  return (
    <>
      {seasonal && (
        <Suspense fallback={null}>
          <SeasonLayer />
        </Suspense>
      )}
      {/* F-024 CA-3: its cache ends at its next start or end, apart from the header's. */}
      <Suspense fallback={null}>
        <AnnouncementBar />
      </Suspense>
      <SiteHeader paths={paths} />
      {children}
      <SiteFooter paths={paths} seasonal={seasonal} />
    </>
  );
}
