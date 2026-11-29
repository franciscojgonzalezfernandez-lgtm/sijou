import { getTranslations } from "next-intl/server";

import type { Locale } from "@/i18n/locales";
import type { ProductPhoto } from "@/lib/catalog";

/** Invoker Commands (`commandfor`/`command`) are not in React's types yet. */
const invoke = (target: string, command: "show-modal") =>
  ({ commandfor: target, command }) as Record<string, string>;
const closedByAny = { closedby: "any" } as Record<string, string>;

/** Half the page from 1024 px (in a 72rem page), the full width below. */
const SIZES = "(min-width: 72rem) 34rem, (min-width: 64rem) 50vw, calc(100vw - 2rem)";

/**
 * CA-7, CA-10, constitution IX: the gallery as plain HTML. Photos slide with CSS scroll-snap, the
 * thumbnails are links to each photo, and each photo opens large in a native `<dialog>` with
 * Invoker Commands (no JavaScript; `VariantPicker` covers browsers without them). The first photo
 * is the page's LCP; the large ones load only when their dialog opens.
 */
export async function ProductGallery({
  locale,
  name,
  photos,
  shown,
}: {
  locale: Locale;
  name: string;
  photos: ProductPhoto[];
  /** Photos of the default variant (F-011 CA-5). */
  shown: boolean[];
}) {
  const [t, common] = await Promise.all([
    getTranslations({ locale, namespace: "Product" }),
    getTranslations({ locale, namespace: "Common" }),
  ]);
  const total = photos.length;
  const first = shown.indexOf(true);

  return (
    <section aria-label={t("photos", { name })} className="flex min-w-0 flex-col gap-3">
      <ul
        data-gallery
        className="bg-surface flex snap-x snap-mandatory [scrollbar-width:thin] overflow-x-auto overscroll-x-contain rounded-md"
      >
        {photos.map((photo, index) => {
          const n = index + 1;
          const dialog = `zoom-${n}`;
          const title = t("zoomTitle", { name, n, total });
          return (
            <li
              key={n}
              id={`photo-${n}`}
              data-photo={photo.variants.join(",")}
              hidden={!shown[index]}
              className="relative w-full shrink-0 snap-center"
            >
              {/* F-010 D-2: Payload already generates WebP sizes; Vercel image optimization would use quota. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photo.image.src}
                srcSet={photo.image.srcSet}
                sizes={SIZES}
                width={photo.image.width}
                height={photo.image.height}
                alt={photo.image.alt}
                loading={index === first ? "eager" : "lazy"}
                fetchPriority={index === first ? "high" : undefined}
                className="aspect-square h-auto w-full object-cover"
              />
              <button
                type="button"
                {...invoke(dialog, "show-modal")}
                aria-haspopup="dialog"
                className="bg-raised text-ink border-control absolute right-3 bottom-3 inline-flex size-11 items-center justify-center rounded-full border shadow-sm"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  className="size-5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.5-3.5M11 8v6M8 11h6" />
                </svg>
                <span className="sr-only">{t("zoom", { n })}</span>
              </button>
              <dialog
                id={dialog}
                aria-label={title}
                {...closedByAny}
                className="bg-raised m-auto max-h-[95dvh] max-w-[min(95vw,64rem)] rounded-md p-0 backdrop:bg-black/70"
              >
                <form method="dialog" className="flex justify-end p-2">
                  <button className="text-ink inline-flex min-h-11 items-center rounded-md px-4 underline underline-offset-4">
                    {common("close")}
                  </button>
                </form>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.image.src}
                  srcSet={photo.image.srcSet}
                  sizes="min(95vw, 64rem)"
                  width={photo.image.width}
                  height={photo.image.height}
                  alt={photo.image.alt}
                  loading="lazy"
                  className="h-auto max-h-[calc(95dvh-3.75rem)] w-full object-contain"
                />
              </dialog>
            </li>
          );
        })}
      </ul>
      {total > 1 && (
        <nav aria-label={t("thumbnails")}>
          <ul className="flex flex-wrap gap-2">
            {photos.map((photo, index) => (
              <li key={index} data-photo={photo.variants.join(",")} hidden={!shown[index]}>
                <a
                  href={`#photo-${index + 1}`}
                  aria-label={t("photo", { n: index + 1, total })}
                  className="border-line hover:border-control block size-16 overflow-hidden rounded-sm border"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.image.src}
                    width={photo.image.width}
                    height={photo.image.height}
                    alt=""
                    loading="lazy"
                    className="size-full object-cover"
                  />
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </section>
  );
}
