import { describe, expect, it } from "vitest";

import {
  analyticsConfig,
  observabilityTestEnabled,
  prepareEvent,
  routeOf,
  sentryLabels,
} from "./config";

describe("sentryLabels (CA-1)", () => {
  it("CA-1: uses Vercel's environment and commit", () => {
    expect(sentryLabels({ VERCEL_ENV: "production", VERCEL_GIT_COMMIT_SHA: "abc123" })).toEqual({
      environment: "production",
      release: "abc123",
    });
  });

  it("CA-1: outside Vercel, ci in CI and local elsewhere, never production", () => {
    expect(sentryLabels({ CI: "true", NODE_ENV: "production" })).toEqual({
      environment: "ci",
      release: "local",
    });
    expect(sentryLabels({ NODE_ENV: "production" }).environment).toBe("local");
  });
});

describe("observabilityTestEnabled (D-4)", () => {
  it("is on only with OBSERVABILITY_TEST=on", () => {
    expect(observabilityTestEnabled({ OBSERVABILITY_TEST: "on" })).toBe(true);
    expect(observabilityTestEnabled({ OBSERVABILITY_TEST: "on", VERCEL_ENV: "preview" })).toBe(
      true,
    );
    expect(observabilityTestEnabled({ OBSERVABILITY_TEST: "true" })).toBe(false);
    expect(observabilityTestEnabled({})).toBe(false);
  });

  it("is never on in production", () => {
    expect(observabilityTestEnabled({ OBSERVABILITY_TEST: "on", VERCEL_ENV: "production" })).toBe(
      false,
    );
  });
});

describe("analyticsConfig (CA-4)", () => {
  it("CA-4: each tool runs only in production and with its switch on", () => {
    expect(
      analyticsConfig({
        VERCEL_ENV: "production",
        VERCEL_WEB_ANALYTICS: "on",
        VERCEL_SPEED_INSIGHTS: "on",
      }),
    ).toEqual({ webAnalytics: true, speedInsights: true });
    expect(analyticsConfig({ VERCEL_ENV: "production", VERCEL_WEB_ANALYTICS: "on" })).toEqual({
      webAnalytics: true,
      speedInsights: false,
    });
    expect(
      analyticsConfig({
        VERCEL_ENV: "preview",
        VERCEL_WEB_ANALYTICS: "on",
        VERCEL_SPEED_INSIGHTS: "on",
      }),
    ).toEqual({ webAnalytics: false, speedInsights: false });
    expect(analyticsConfig({})).toEqual({ webAnalytics: false, speedInsights: false });
  });
});

describe("routeOf (CA-1)", () => {
  it("CA-1: prefers the Next.js route template", () => {
    expect(
      routeOf({
        transaction: "GET /es/x",
        contexts: { nextjs: { router_path: "/[locale]/products/[slug]" } },
      }),
    ).toBe("/[locale]/products/[slug]");
  });

  it("falls back to the transaction name without its method", () => {
    expect(routeOf({ transaction: "GET /api/test" })).toBe("/api/test");
    expect(routeOf({ transaction: "/es/cart", contexts: { nextjs: { router_path: 3 } } })).toBe(
      "/es/cart",
    );
    expect(routeOf({})).toBeUndefined();
  });
});

describe("prepareEvent (CA-1, CA-2)", () => {
  const identity = <T>(event: T) => event;

  it("CA-1: adds the route tag from the Next.js context, keeping other tags", () => {
    expect(
      prepareEvent(
        { tags: { alert: "x" }, contexts: { nextjs: { router_path: "/api/a" } } },
        identity,
      ),
    ).toEqual({
      tags: { alert: "x", route: "/api/a" },
      contexts: { nextjs: { router_path: "/api/a" } },
    });
    expect(prepareEvent({ transaction: "GET /b" }, identity)).toEqual({
      transaction: "GET /b",
      tags: { route: "/b" },
    });
  });

  it("CA-1: keeps a route set by the caller, and adds none when there is no route", () => {
    expect(prepareEvent({ tags: { route: "/es" }, transaction: "GET /x" }, identity).tags).toEqual({
      route: "/es",
    });
    expect(prepareEvent({ level: "error" } as { tags?: object }, identity)).toEqual({
      level: "error",
    });
  });

  it("CA-2: runs the scrubber last", () => {
    expect(prepareEvent({ transaction: "GET /c" }, () => ({ scrubbed: true }) as never)).toEqual({
      scrubbed: true,
    });
  });
});
