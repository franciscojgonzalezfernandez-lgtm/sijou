import { describe, expect, it } from "vitest";

import { isCronAuthorized } from "./cron";

const SECRET = "x".repeat(24); // test value, not a real secret

describe("isCronAuthorized", () => {
  it("accepts the exact bearer header", () => {
    expect(isCronAuthorized(`Bearer ${SECRET}`, SECRET)).toBe(true);
  });

  it("refuses a missing, wrong or differently long header", () => {
    expect(isCronAuthorized(null, SECRET)).toBe(false);
    expect(isCronAuthorized("Bearer nope", SECRET)).toBe(false);
    expect(isCronAuthorized(SECRET, SECRET)).toBe(false);
  });

  it("refuses everything when the secret is missing or too short", () => {
    expect(isCronAuthorized("Bearer ", undefined)).toBe(false);
    expect(isCronAuthorized("Bearer short", "short")).toBe(false);
  });
});
