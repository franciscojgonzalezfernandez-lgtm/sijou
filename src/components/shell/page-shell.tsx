import type { ReactNode } from "react";

import { Breeze } from "@/components/breeze/breeze";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import type { LocalizedPaths } from "@/i18n/alternates";

/**
 * The shop frame (F-020): header, the page's own `<main id="main">` and footer. Each page passes
 * its URL in every language, which the language switchers and `aria-current` need. Behind it all,
 * the falling leaves of the "Brisa" motion (F-027).
 */
export function PageShell({ paths, children }: { paths: LocalizedPaths; children: ReactNode }) {
  return (
    <>
      <Breeze />
      <SiteHeader paths={paths} />
      {children}
      <SiteFooter paths={paths} />
    </>
  );
}
