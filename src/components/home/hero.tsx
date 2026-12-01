import type { CSSProperties } from "react";
import { getTranslations } from "next-intl/server";

import { LEAF, LEAVES, leafTransform, SPRIG_STEM } from "@/components/brand/sprig";
import { buttonClasses } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/locales";

/** The sprig's base in its own units: it leans around this point (F-027 CA-2). */
const PIVOT = "29 122";

/** A large blurred sprig: the shadow of a branch between the sun and the wall. */
function ShadowSprig({ transform }: { transform: string }) {
  return (
    <g transform={transform}>
      <path d={SPRIG_STEM} fill="none" stroke="currentColor" strokeWidth="2.5" />
      {LEAVES.map(([x, y, r, s]) => (
        <path key={`${x}-${y}`} d={LEAF} transform={leafTransform([x, y, r, s * 1.6])} />
      ))}
    </g>
  );
}

/**
 * Home hero (F-027 CA-3). Server-rendered: the sprig draws itself and the shadows drift with CSS
 * only; the Breeze engine, once loaded, sways the sprig with the wind (`data-breeze-*`).
 */
export async function Hero({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale, namespace: "Home" });
  return (
    <section aria-labelledby="hero-title" className="relative overflow-hidden">
      {/* Each shadow is its own composited layer: the blur is drawn once and only moved. */}
      <div aria-hidden="true" className="breeze-dapple-layer">
        <div className="breeze-dapple">
          <svg viewBox="0 0 600 600" preserveAspectRatio="xMidYMid slice" fill="currentColor">
            <ShadowSprig transform="translate(160 -40) rotate(18) scale(4.2)" />
          </svg>
        </div>
        <div className="breeze-dapple breeze-dapple-late">
          <svg viewBox="0 0 600 600" preserveAspectRatio="xMidYMid slice" fill="currentColor">
            <ShadowSprig transform="translate(380 -20) rotate(-24) scale(3.4)" />
            <ShadowSprig transform="translate(40 120) rotate(40) scale(2.6)" />
          </svg>
        </div>
      </div>
      <div className="page-gutter relative mx-auto grid w-full max-w-(--content-max) items-center gap-8 py-12 md:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)] md:py-20">
        <div className="flex min-w-0 flex-col gap-6">
          <p className="type-label text-earth-ink breeze-rise">{t("eyebrow")}</p>
          <h1 id="hero-title" className="type-hero text-brand breeze-unveil">
            {t.rich("title", { em: (chunks) => <em className="text-accent-ink">{chunks}</em> })}
          </h1>
          <p
            className="type-body measure text-ink-muted breeze-rise"
            style={{ "--breeze-delay": "0.35s" } as CSSProperties}
          >
            {t("lede")}
          </p>
          <div
            className="breeze-rise flex flex-wrap items-center gap-x-6 gap-y-3"
            style={{ "--breeze-delay": "0.5s" } as CSSProperties}
          >
            <Link href="/products" className={buttonClasses("primary", "px-6")}>
              {t("cta")}
            </Link>
            <p className="type-body-sm text-ink-muted">{t("tagline")}</p>
          </div>
        </div>
        <div
          aria-hidden="true"
          className="text-brand -order-1 flex justify-end md:order-none md:justify-center"
        >
          <svg
            viewBox="-30 -14 120 146"
            className="breeze-sprig h-56 w-auto overflow-visible md:h-[32rem]"
          >
            <circle cx="31" cy="60" r="52" className="breeze-halo" />
            <g data-breeze-sway={PIVOT}>
              <path d={SPRIG_STEM} pathLength={1} className="breeze-stem" />
              {LEAVES.map((leaf, i) => (
                <g
                  key={leaf.join()}
                  data-breeze-leaf={leaf.join(" ")}
                  transform={leafTransform(leaf)}
                >
                  <path
                    d={LEAF}
                    className="breeze-sprout"
                    style={{ "--breeze-delay": `${0.7 + i * 0.13}s` } as CSSProperties}
                  />
                  <path d="M2 0 L17 0" className="breeze-rib" />
                </g>
              ))}
            </g>
          </svg>
        </div>
      </div>
    </section>
  );
}
