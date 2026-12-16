interface SizedFile {
  url?: string | null;
  width?: number | null;
  height?: number | null;
}

export interface MediaLike extends SizedFile {
  sizes?: Record<string, SizedFile | null | undefined> | null;
}

/** F-025 CA-7: name of the 1200×630 Open Graph size (see the Media collection). */
export const OG_SIZE_NAME = "og";

/**
 * F-041 CA-7 (plan D-10): name of the small square JPEG the order emails show. Mail clients such
 * as Outlook do not draw WebP, the format of every other size.
 */
export const EMAIL_SIZE_NAME = "email";
/** Stored at twice the size it is shown at, for sharp screens. */
export const EMAIL_SIZE_PIXELS = 192;
export const EMAIL_IMAGE_SHOWN = EMAIL_SIZE_PIXELS / 2;

/** Crops with their own shape: never candidates for the page's responsive images. */
const CROPPED_SIZES: readonly string[] = [OG_SIZE_NAME, EMAIL_SIZE_NAME];

export interface ResponsiveImage {
  src: string;
  srcSet: string;
  width: number;
  height: number;
}

/** Root-relative URL when it points at our own origin (local uploads), else unchanged (Blob). */
export function sameOriginPath(url: string, origin: string | undefined): string {
  return origin && url.startsWith(`${origin}/`) ? url.slice(origin.length) : url;
}

/**
 * Responsive `<img>` attributes from Payload's generated sizes (F-010 D-2): every size with a URL
 * and width becomes a `srcset` candidate. Returns null when the original has no URL or size.
 */
export function responsiveImage(
  media: MediaLike | null | undefined,
  origin?: string,
): ResponsiveImage | null {
  if (!media?.url || !media.width || !media.height) return null;
  const url = (value: string) => sameOriginPath(value, origin);
  const candidates = Object.entries(media.sizes ?? {})
    // The Open Graph and email crops have another shape: never candidates for the page's images.
    .flatMap(([name, size]) => (CROPPED_SIZES.includes(name) ? [] : [size]))
    .filter((size): size is SizedFile & { url: string; width: number } =>
      Boolean(size?.url && size.width),
    )
    .sort((a, b) => a.width - b.width);
  const smallest = candidates[0];
  const srcSet = [...candidates.map((size) => `${url(size.url)} ${size.width}w`)];
  if (!candidates.some((size) => size.width === media.width)) {
    srcSet.push(`${url(media.url)} ${media.width}w`);
  }
  return {
    src: url(smallest?.url ?? media.url),
    srcSet: srcSet.join(", "),
    width: media.width,
    height: media.height,
  };
}

/**
 * F-025 CA-7 (plan D-6): the photo's 1200×630 Open Graph crop or, for a photo uploaded before it
 * existed, its widest size. Null without a usable file.
 */
export function openGraphImage(
  media: MediaLike | null | undefined,
): { url: string; width: number; height: number } | null {
  const og = media?.sizes?.[OG_SIZE_NAME];
  if (og?.url && og.width && og.height) return { url: og.url, width: og.width, height: og.height };
  const widest = Object.entries(media?.sizes ?? {})
    .flatMap(([name, size]) =>
      !CROPPED_SIZES.includes(name) && size?.url && size.width && size.height
        ? [{ url: size.url, width: size.width, height: size.height }]
        : [],
    )
    .sort((a, b) => b.width - a.width)[0];
  if (widest) return widest;
  return media?.url && media.width && media.height
    ? { url: media.url, width: media.width, height: media.height }
    : null;
}

/**
 * F-041 CA-7: the photo a line of an order email shows, as an absolute URL (an email has no
 * origin of its own). Null when the photo has no email size yet (uploaded before F-041 and not
 * regenerated): the line is then shown without a photo.
 */
export function emailImage(media: MediaLike | null | undefined, origin: string): string | null {
  const url = media?.sizes?.[EMAIL_SIZE_NAME]?.url;
  if (!url) return null;
  try {
    return new URL(url, origin).toString();
  } catch {
    return null;
  }
}
