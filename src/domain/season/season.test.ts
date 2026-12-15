import { describe, expect, it } from "vitest";

import {
  calendarSeason,
  nextSeasonChange,
  SEASON_SETTINGS,
  secondsToSeasonChange,
  seasonSetting,
  shownSeason,
} from "./season";

/** Midnight in Switzerland, with the offset of that date. */
const CHANGES = [
  ["2027-03-21T00:00:00+01:00", "winter", "spring"],
  ["2027-06-21T00:00:00+02:00", "spring", "summer"],
  ["2027-09-23T00:00:00+02:00", "summer", "autumn"],
  ["2027-12-21T00:00:00+01:00", "autumn", "winter"],
] as const;

describe("seasonSetting (F-028 CA-1)", () => {
  it("CA-1: keeps every option and falls back to autumn", () => {
    for (const option of SEASON_SETTINGS) expect(seasonSetting(option)).toBe(option);
    for (const value of [null, undefined, "", "monsoon"]) {
      expect(seasonSetting(value)).toBe("autumn");
    }
  });
});

describe("the calendar (F-028 CA-4)", () => {
  it.each(CHANGES)("CA-4: changes at Swiss midnight on %s", (date, before, after) => {
    const change = new Date(date);
    const justBefore = new Date(change.getTime() - 1);
    expect(calendarSeason(justBefore)).toBe(before);
    expect(calendarSeason(change)).toBe(after);
    expect(nextSeasonChange(justBefore)).toEqual(change);
    expect(nextSeasonChange(change).getTime()).toBeGreaterThan(change.getTime());
  });

  it.each([2026, 2027, 2028, 2032])("CA-4: the Swiss clock reads 00:00 in %i", (year) => {
    let at = new Date(Date.UTC(year, 0, 1));
    const days = Array.from({ length: 4 }, () => {
      at = nextSeasonChange(at);
      return at.toLocaleString("sv-SE", { timeZone: "Europe/Zurich" });
    });
    expect(days).toEqual([
      `${year}-03-21 00:00:00`,
      `${year}-06-21 00:00:00`,
      `${year}-09-23 00:00:00`,
      `${year}-12-21 00:00:00`,
    ]);
  });

  it("CA-4: winter runs over New Year", () => {
    expect(calendarSeason(new Date("2027-01-01T12:00:00Z"))).toBe("winter");
    expect(nextSeasonChange(new Date("2026-12-31T12:00:00Z"))).toEqual(
      new Date("2027-03-21T00:00:00+01:00"),
    );
  });
});

describe("shownSeason and its cache (F-028 CA-4, CA-5)", () => {
  const july = new Date("2027-07-01T12:00:00Z");

  it("CA-5: off shows nothing", () => expect(shownSeason("off", july)).toBeNull());

  it("CA-4: auto follows the calendar; a chosen season ignores it", () => {
    expect(shownSeason("auto", july)).toBe("summer");
    expect(shownSeason("winter", july)).toBe("winter");
  });

  it("CA-4: only auto expires, at the next change", () => {
    expect(secondsToSeasonChange("auto", new Date("2027-06-20T21:59:00.500Z"))).toBe(60);
    expect(secondsToSeasonChange("summer", july)).toBeNull();
    expect(secondsToSeasonChange("off", july)).toBeNull();
  });
});
