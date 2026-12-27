import { contentLocales } from "@/domain/products/readiness";

import { type Localized, missingLocales } from "./blocks";
import { hasLink, isLinkComplete, type LinkInput } from "./link";

export const MAX_ANNOUNCEMENT_LENGTH = 120;

const LOCALE_NAMES = { es: "español", en: "inglés", de: "alemán" } as const;
/** The longest a cached bar lives without a date ahead: an hour (as listings). */
export const MAX_ANNOUNCEMENT_CACHE_SECONDS = 3_600;

/** The announcement bar as stored (F-024 CA-3), with its text in every language. */
export interface AnnouncementInput {
  active?: boolean | null;
  text?: Localized;
  link?: LinkInput | null;
  startsAt?: string | null;
  endsAt?: string | null;
}

const time = (value: string | null | undefined): number | null => {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
};

/** CA-3: active, and now inside its optional dates (start included, end excluded). */
export function announcementVisible(bar: AnnouncementInput, now: Date): boolean {
  if (!bar.active) return false;
  const start = time(bar.startsAt);
  const end = time(bar.endsAt);
  const at = now.getTime();
  return (start === null || start <= at) && (end === null || at < end);
}

/**
 * How long a cached bar stays right: until its next start or end, so it appears and expires on
 * time without anyone saving (CA-3), and at most an hour. Never less than a second.
 */
export function announcementCacheSeconds(bar: AnnouncementInput, now: Date): number {
  const at = now.getTime();
  const ahead = [time(bar.startsAt), time(bar.endsAt)].filter(
    (ms): ms is number => ms !== null && ms > at,
  );
  if (!bar.active || ahead.length === 0) return MAX_ANNOUNCEMENT_CACHE_SECONDS;
  const seconds = Math.ceil((Math.min(...ahead) - at) / 1000);
  return Math.max(1, Math.min(seconds, MAX_ANNOUNCEMENT_CACHE_SECONDS));
}

/**
 * Why the bar cannot be switched on, as Spanish sentences for the admin (CA-2, CA-3): its text
 * in every language, a complete link, and an end after the start. An inactive bar may be saved
 * half done.
 */
export function announcementProblems(bar: AnnouncementInput): string[] {
  const problems: string[] = [];
  const start = time(bar.startsAt);
  const end = time(bar.endsAt);
  if (start !== null && end !== null && end <= start) {
    problems.push("La fecha de fin tiene que ser posterior a la de inicio.");
  }
  if (!bar.active) return problems;
  const missing = missingLocales(bar.text);
  if (missing.length > 0) {
    problems.push(
      `Para activarla, falta el texto en ${missing.map((l) => LOCALE_NAMES[l]).join(", ")}.`,
    );
  }
  for (const locale of contentLocales) {
    const text = bar.text?.[locale];
    if (typeof text === "string" && text.length > MAX_ANNOUNCEMENT_LENGTH) {
      problems.push(
        `El texto en ${LOCALE_NAMES[locale]} pasa de ${MAX_ANNOUNCEMENT_LENGTH} caracteres.`,
      );
      break;
    }
  }
  if (hasLink(bar.link) && !isLinkComplete(bar.link as LinkInput)) {
    problems.push("El enlace no tiene destino (o la URL no empieza por https://).");
  }
  return problems;
}

/**
 * Next leaves a cache entry that expires within 5 minutes out of the prerendered shell, and its
 * renders log "Unexpected cache miss" (and can fail a client navigation). Never expire sooner.
 */
export const MIN_CACHE_EXPIRE_SECONDS = 300;

/**
 * Next also leaves an entry that goes stale within 30 seconds out of the prerendered page, and a
 * page that needs it outside a Suspense boundary answers 500 (F-071). Never go stale sooner.
 */
export const MIN_CACHE_STALE_SECONDS = 30;

/**
 * Cache life for data that changes at a known time `seconds` away (CA-3). Further than 5 minutes,
 * the entry expires exactly then. Closer, it goes stale then and expires 5 minutes after it was
 * made, so the change shows at most 5 minutes late. In the last 30 seconds, a browser that already
 * has the page may keep it until 30 seconds after it was made.
 */
export function timedCacheLife(seconds: number): {
  stale: number;
  revalidate: number;
  expire: number;
} {
  return {
    stale: Math.max(seconds, MIN_CACHE_STALE_SECONDS),
    revalidate: seconds,
    expire: Math.max(seconds + 1, MIN_CACHE_EXPIRE_SECONDS),
  };
}
