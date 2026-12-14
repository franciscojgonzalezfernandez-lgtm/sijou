import { describe, expect, it } from "vitest";

import { stripeMode } from "./mode";

// Shaped like Stripe keys, not real ones.
const SK_TEST = ["sk", "test", "abc"].join("_");
const RK_TEST = ["rk", "test", "abc"].join("_");
const PK_TEST = ["pk", "test", "abc"].join("_");
const SK_LIVE = ["sk", "live", "abc"].join("_");
const RK_LIVE = ["rk", "live", "abc"].join("_");
const PK_LIVE = ["pk", "live", "abc"].join("_");

describe("stripeMode (F-032 CA-10)", () => {
  it("is off without keys", () => {
    expect(stripeMode(undefined, undefined, "production")).toEqual({ kind: "off" });
  });

  it("needs both keys", () => {
    expect(stripeMode(undefined, PK_TEST, undefined)).toMatchObject({
      kind: "error",
      variable: "STRIPE_SECRET_KEY",
      reason: "missing",
    });
    expect(stripeMode(SK_TEST, undefined, undefined)).toMatchObject({
      kind: "error",
      variable: "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
      reason: "missing",
    });
  });

  it("CA-10: test keys work everywhere, with a secret or a restricted key", () => {
    for (const env of [undefined, "development", "preview", "production"]) {
      expect(stripeMode(SK_TEST, PK_TEST, env)).toEqual({ kind: "test" });
      expect(stripeMode(RK_TEST, PK_TEST, env)).toEqual({ kind: "test" });
    }
  });

  it("CA-10: live keys only in production", () => {
    expect(stripeMode(RK_LIVE, PK_LIVE, "production")).toEqual({ kind: "live" });
    for (const env of [undefined, "development", "preview"]) {
      expect(stripeMode(SK_LIVE, PK_LIVE, env)).toMatchObject({
        kind: "error",
        variable: "STRIPE_SECRET_KEY",
      });
    }
  });

  it("refuses keys of two modes", () => {
    expect(stripeMode(SK_TEST, PK_LIVE, "production")).toMatchObject({
      kind: "error",
      variable: "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
    });
  });

  it("refuses what is not a Stripe key, or the keys swapped", () => {
    expect(stripeMode("nope", PK_TEST, undefined)).toMatchObject({
      kind: "error",
      variable: "STRIPE_SECRET_KEY",
    });
    expect(stripeMode(PK_TEST, PK_TEST, undefined)).toMatchObject({
      kind: "error",
      variable: "STRIPE_SECRET_KEY",
    });
    expect(stripeMode(SK_TEST, SK_TEST, undefined)).toMatchObject({
      kind: "error",
      variable: "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
    });
  });
});
