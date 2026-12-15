/**
 * Seasonal animation (F-028): which season the shop shows, from the admin's choice and the date.
 */
export const SEASONS = ["autumn", "winter", "spring", "summer"] as const;
export type Season = (typeof SEASONS)[number];

/** What the admin can choose (CA-1): follow the calendar, one season, or no animation. */
export const SEASON_SETTINGS = ["auto", ...SEASONS, "off"] as const;
export type SeasonSetting = (typeof SEASON_SETTINGS)[number];

export const DEFAULT_SEASON: SeasonSetting = "autumn";

/** The saved choice; empty or unknown falls back to autumn. */
export function seasonSetting(value: unknown): SeasonSetting {
  return SEASON_SETTINGS.find((setting) => setting === value) ?? DEFAULT_SEASON;
}

/**
 * CA-4: midnight in Switzerland on 21 March, 21 June, 23 September and 21 December, in UTC. The
 * offset of each date never varies: summer time runs from the last Sunday of March (the 25th at
 * the earliest) to the last one of October.
 */
function seasonChanges(year: number): { season: Season; at: number }[] {
  return [
    { season: "spring", at: Date.UTC(year, 2, 20, 23) },
    { season: "summer", at: Date.UTC(year, 5, 20, 22) },
    { season: "autumn", at: Date.UTC(year, 8, 22, 22) },
    { season: "winter", at: Date.UTC(year, 11, 20, 23) },
  ];
}

/** The season of the northern calendar at `now`, in Swiss time. */
export function calendarSeason(now: Date): Season {
  const passed = seasonChanges(now.getUTCFullYear()).filter(({ at }) => at <= now.getTime());
  return passed.at(-1)?.season ?? "winter";
}

/** When the calendar season changes next. */
export function nextSeasonChange(now: Date): Date {
  const year = now.getUTCFullYear();
  const next = seasonChanges(year).find(({ at }) => at > now.getTime());
  return new Date(next?.at ?? seasonChanges(year + 1)[0]!.at);
}

/** The season to show, or `null` for no animation at all (CA-5). */
export function shownSeason(setting: SeasonSetting, now: Date): Season | null {
  if (setting === "off") return null;
  return setting === "auto" ? calendarSeason(now) : setting;
}

/** Seconds until the shown season changes by itself, or `null` when only a save changes it. */
export function secondsToSeasonChange(setting: SeasonSetting, now: Date): number | null {
  if (setting !== "auto") return null;
  return Math.ceil((nextSeasonChange(now).getTime() - now.getTime()) / 1000);
}
