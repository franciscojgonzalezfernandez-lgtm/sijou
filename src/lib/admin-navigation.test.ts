import { describe, expect, it } from "vitest";

import { isOutsideAdminVisit } from "./admin-navigation";

const visit = (
  overrides: {
    method?: string;
    pathname?: string;
    site?: string;
    mode?: string;
    dest?: string;
  } = {},
) =>
  isOutsideAdminVisit({
    method: overrides.method ?? "GET",
    pathname: overrides.pathname ?? "/admin/globals/home",
    headers: new Headers({
      "sec-fetch-site": overrides.site ?? "cross-site",
      "sec-fetch-mode": overrides.mode ?? "navigate",
      "sec-fetch-dest": overrides.dest ?? "document",
    }),
  });

describe("isOutsideAdminVisit", () => {
  it("accepts an admin page opened from a link on another site", () => {
    expect(visit()).toBe(true);
    expect(visit({ pathname: "/admin" })).toBe(true);
  });

  it("leaves visits Payload already accepts as they are", () => {
    expect(visit({ site: "none" })).toBe(false);
    expect(visit({ site: "same-origin" })).toBe(false);
  });

  it("keeps Payload's check on writes, frames, scripts and the API", () => {
    expect(visit({ method: "POST" })).toBe(false);
    expect(visit({ dest: "iframe" })).toBe(false);
    expect(visit({ mode: "cors", dest: "empty" })).toBe(false);
    expect(visit({ pathname: "/api/users/me" })).toBe(false);
    expect(visit({ pathname: "/administrator" })).toBe(false);
  });

  it("does nothing without the browser's headers", () => {
    expect(isOutsideAdminVisit({ method: "GET", pathname: "/admin", headers: new Headers() })).toBe(
      false,
    );
  });
});
