import { describe, expect, it } from "vitest";

import { MY_ORDERS_SEGMENT, PAY_SEGMENT } from "@/domain/orders/lifecycle-emails";
import { RESERVATION_SEGMENT } from "@/domain/orders/reservation-choices";

import {
  CIRCULAR,
  EMAIL,
  MAX_DEPTH,
  PHONE,
  REDACTED,
  TOKEN,
  TRUNCATED,
  scrubEvent,
  scrubString,
  stripQuery,
} from "./scrub";

describe("scrubString (CA-2)", () => {
  it("CA-2: replaces emails", () => {
    expect(scrubString("Order for jane.doe+shop@example.co.uk failed")).toBe(
      `Order for ${EMAIL} failed`,
    );
  });

  it("CA-2: replaces international and Swiss phone numbers", () => {
    expect(scrubString("Call +41 79 123 45 67 now")).toBe(`Call ${PHONE} now`);
    expect(scrubString("Call 079 123 45 67 now")).toBe(`Call ${PHONE} now`);
    expect(scrubString("Call 0791234567")).toBe(`Call ${PHONE}`);
  });

  it("CA-2: replaces tokens", () => {
    expect(scrubString("Authorization: Bearer abc.def-ghi==")).toBe(`Authorization: ${TOKEN}`);
    expect(scrubString("key sk_live_51Habc and sk_test_X1 and rk_live_9")).toBe(
      `key ${TOKEN} and ${TOKEN} and ${TOKEN}`,
    );
    expect(scrubString("secret whsec_abc123")).toBe(`secret ${TOKEN}`);
    expect(scrubString("jwt eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl end")).toBe(`jwt ${TOKEN} end`);
    expect(scrubString("cookie payload-token=abc123; lang=de")).toBe(`cookie ${TOKEN}; lang=de`);
  });

  it("F-041, F-042, F-061: hides the secret of a link in any language", () => {
    const secret = "sample-link_".padEnd(43, "x");
    const segments = [MY_ORDERS_SEGMENT, PAY_SEGMENT, RESERVATION_SEGMENT].flatMap((segment) =>
      Object.values(segment),
    );
    expect(segments).toHaveLength(9);
    for (const segment of segments) {
      const scrubbed = scrubString(`GET https://shop.example/es/${segment}/${secret} failed`);
      expect(scrubbed).not.toContain(secret);
      expect(scrubbed).toContain(`/${segment}/`);
    }
    // A product slug of the same length elsewhere is not a secret.
    const slug = `/es/productos/${"a".repeat(40)}`;
    expect(scrubString(slug)).toBe(slug);
  });

  it("leaves ordinary text, ids and commit hashes alone", () => {
    const text = "TypeError: x is undefined at 0123456789abcdef (line 42, 2026-12-06)";
    expect(scrubString(text)).toBe(text);
  });
});

describe("stripQuery", () => {
  it("drops the query string and the fragment", () => {
    expect(stripQuery("https://shop.test/es/buscar?q=jane%40example.com#top")).toBe(
      "https://shop.test/es/buscar",
    );
    expect(stripQuery("/es/cuenta#datos")).toBe("/es/cuenta");
    expect(stripQuery("/es")).toBe("/es");
  });
});

describe("scrubEvent (CA-2)", () => {
  it("CA-2: scrubs the message, the exception, extra data and breadcrumbs", () => {
    const event = {
      message: "Failed for jane@example.com",
      exception: { values: [{ type: "Error", value: "token sk_live_abc for +41 79 123 45 67" }] },
      extra: { note: "ask bob@example.com", count: 3, ok: true, missing: null },
      breadcrumbs: [{ message: "login jane@example.com", data: { url: "/x" } }],
    };
    expect(scrubEvent(event)).toEqual({
      message: `Failed for ${EMAIL}`,
      exception: { values: [{ type: "Error", value: `token ${TOKEN} for ${PHONE}` }] },
      extra: { note: `ask ${EMAIL}`, count: 3, ok: true, missing: null },
      breadcrumbs: [{ message: `login ${EMAIL}`, data: { url: "/x" } }],
    });
  });

  it("CA-2: redacts personal keys at any depth, whatever their spelling", () => {
    const event = {
      extra: {
        order: {
          shipping_address: { street: "Bahnhofstrasse 1" },
          customer: { firstName: "Jane", "last-name": "Doe", Phone: "1", PostalCode: "8001" },
        },
        list: [{ email: "x" }],
      },
      sdk: { name: "sentry.javascript.nextjs" },
    };
    expect(scrubEvent(event)).toEqual({
      extra: {
        order: {
          shipping_address: REDACTED,
          customer: {
            firstName: REDACTED,
            "last-name": REDACTED,
            Phone: REDACTED,
            PostalCode: REDACTED,
          },
        },
        list: [{ email: REDACTED }],
      },
      sdk: { name: "sentry.javascript.nextjs" },
    });
  });

  it("CA-2: keeps only the user id", () => {
    expect(scrubEvent({ user: { id: "42", email: "a@b.ch", ip_address: "1.2.3.4" } })).toEqual({
      user: { id: "42" },
    });
    expect(scrubEvent({ user: { ip_address: "{{auto}}" } })).toEqual({ user: {} });
  });

  it("CA-2: drops cookies, bodies, query strings and unsafe headers from the request", () => {
    const event = {
      request: {
        method: "POST",
        url: "https://shop.test/api/checkout?email=jane@example.com",
        query_string: "email=jane@example.com",
        cookies: { "payload-token": "abc" },
        data: { email: "jane@example.com" },
        env: { REMOTE_ADDR: "1.2.3.4" },
        headers: {
          "User-Agent": "Mozilla/5.0",
          cookie: "payload-token=abc",
          authorization: "Bearer abc",
          "x-forwarded-for": "1.2.3.4",
          Referer: "https://shop.test/es/buscar?q=jane",
          "accept-language": "de-CH",
        },
      },
    };
    expect(scrubEvent(event)).toEqual({
      request: {
        method: "POST",
        url: "https://shop.test/api/checkout",
        headers: {
          "User-Agent": "Mozilla/5.0",
          Referer: "https://shop.test/es/buscar",
          "accept-language": "de-CH",
        },
      },
    });
  });

  it("keeps a request without url or headers as it is", () => {
    expect(scrubEvent({ request: { method: "GET", headers: "odd" } })).toEqual({
      request: { method: "GET" },
    });
  });

  it("CA-2: drops the query string of the Next.js request path", () => {
    const event = {
      contexts: {
        nextjs: { request_path: "/es/buscar?q=jane@example.com", router_path: "/[locale]/x" },
        os: { name: "macOS" },
      },
    };
    expect(scrubEvent(event)).toEqual({
      contexts: {
        nextjs: { request_path: "/es/buscar", router_path: "/[locale]/x" },
        os: { name: "macOS" },
      },
    });
    expect(scrubEvent({ contexts: { nextjs: { router_kind: "App Router" } } })).toEqual({
      contexts: { nextjs: { router_kind: "App Router" } },
    });
    expect(scrubEvent({ contexts: { os: { name: "iOS" } } })).toEqual({
      contexts: { os: { name: "iOS" } },
    });
  });

  it("leaves an event with nothing personal unchanged, without mutating the input", () => {
    const event = { level: "error", tags: { route: "/[locale]" }, timestamp: 1 };
    const frozen = Object.freeze({ ...event, user: Object.freeze({ id: "1" }) });
    expect(scrubEvent(event)).toEqual(event);
    expect(scrubEvent(frozen)).toEqual({ ...event, user: { id: "1" } });
  });

  it("survives circular references and very deep data", () => {
    const loop: Record<string, unknown> = { label: "loop" };
    loop.self = loop;
    const shared = { value: "x" };
    let deep: Record<string, unknown> = { leaf: "end" };
    for (let level = 0; level < MAX_DEPTH + 2; level += 1) deep = { next: deep };
    const result = scrubEvent({ extra: { loop, a: shared, b: shared, deep } }) as {
      extra: { loop: { self: unknown }; a: unknown; b: unknown; deep: unknown };
    };
    expect(result.extra.loop.self).toBe(CIRCULAR);
    // The same object twice (not a cycle) is kept both times.
    expect(result.extra.a).toEqual(shared);
    expect(result.extra.b).toEqual(shared);
    expect(JSON.stringify(result.extra.deep)).toContain(TRUNCATED);
  });
});
