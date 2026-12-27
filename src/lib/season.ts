import "server-only";

import { cacheLife, cacheTag } from "next/cache";

import { timedCacheLife } from "@/domain/home/announcement";
import { secondsToSeasonChange, type Season, shownSeason } from "@/domain/season/season";
import { SETTINGS_TAG } from "@/globals/Settings";
import { getSettings } from "@/lib/settings";

/** Longest a browser keeps a season without asking again (what the "max" profile uses). */
const MAX_STALE_SECONDS = 300;

/**
 * The season the shop shows, or `null` for no animation (F-028). Cached until the settings are
 * saved (CA-2) and, when it follows the calendar, until the next change of season (CA-4).
 */
export async function getSeason(): Promise<Season | null> {
  "use cache";
  cacheTag(SETTINGS_TAG);

  const { season } = await getSettings();
  const now = new Date();
  const seconds = secondsToSeasonChange(season, now);
  if (seconds === null) cacheLife("max");
  else {
    const life = timedCacheLife(seconds);
    cacheLife({ ...life, stale: Math.min(life.stale, MAX_STALE_SECONDS) });
  }
  return shownSeason(season, now);
}
