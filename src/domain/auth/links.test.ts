import { describe, expect, it } from "vitest";

import { accountLink } from "./links";

describe("accountLink (F-007 D-4)", () => {
  it("builds the link of each account email in the person's language", () => {
    expect(accountLink("https://sijou.ch/", "es", "/account/verify", "a.b")).toBe(
      "https://sijou.ch/es/cuenta/verificar?token=a.b",
    );
    expect(accountLink("https://sijou.ch", "de", "/account/reset", "x y")).toBe(
      "https://sijou.ch/de/konto/neues-passwort?token=x%20y",
    );
  });
});
