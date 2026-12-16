import { describe, expect, it } from "vitest";

import {
  MAX_ATTEMPTS,
  RETRY_DELAYS_MS,
  afterAttempt,
  classifyFailure,
  deliveryMode,
  isBounceEvent,
  isTemplateId,
  resendKey,
  retentionCutoff,
  retryDelay,
  replyToFor,
} from "./outbox";

const now = new Date("2026-12-06T12:00:00Z");
const MIN = 60_000;

describe("replyToFor (F-052 D-7)", () => {
  it("answers a contact message to the customer and the rest to the shop", () => {
    expect(replyToFor("contact-message", { email: "ana@example.com" }, "hola@sijou.ch")).toBe(
      "ana@example.com",
    );
    expect(replyToFor("contact-message", { email: "" }, "hola@sijou.ch")).toBe("hola@sijou.ch");
    expect(replyToFor("contact-message", null, null)).toBeNull();
    expect(replyToFor("test", { email: "ana@example.com" }, "hola@sijou.ch")).toBe("hola@sijou.ch");
  });
});

describe("retryDelay (CA-3)", () => {
  it("CA-3: waits longer after each failure, and gives up after the fifth retry", () => {
    expect([1, 2, 3, 4, 5].map(retryDelay)).toEqual([10, 30, 60, 180, 720].map((m) => m * MIN));
    expect(retryDelay(6)).toBeNull();
    expect(MAX_ATTEMPTS).toBe(6);
    expect(RETRY_DELAYS_MS).toHaveLength(5);
  });
});

describe("classifyFailure", () => {
  it("retries network errors, 429 and 5xx; other 4xx are permanent", () => {
    expect(classifyFailure({})).toBe("retry");
    expect(classifyFailure({ status: 429 })).toBe("retry");
    expect(classifyFailure({ status: 503 })).toBe("retry");
    expect(classifyFailure({ status: 422 })).toBe("permanent");
    expect(classifyFailure({ status: 403 })).toBe("permanent");
  });
});

describe("afterAttempt (CA-3)", () => {
  it("marks a delivered email as sent and a captured one as captured", () => {
    expect(afterAttempt(0, { ok: true, providerId: "re_1", captured: false }, now)).toEqual({
      status: "sent",
      attempts: 1,
      nextAttemptAt: null,
      lastError: null,
      providerId: "re_1",
      sentAt: now,
      alert: false,
    });
    expect(afterAttempt(2, { ok: true, providerId: null, captured: true }, now).status).toBe(
      "captured",
    );
  });

  it("CA-3: schedules a retry after a temporary failure", () => {
    const state = afterAttempt(1, { ok: false, status: 500, error: "boom" }, now);
    expect(state).toEqual({
      status: "pending",
      attempts: 2,
      nextAttemptAt: new Date(now.getTime() + 30 * MIN),
      lastError: "boom",
      providerId: null,
      sentAt: null,
      alert: false,
    });
  });

  it("CA-3: fails and alerts after the last retry", () => {
    const state = afterAttempt(5, { ok: false, error: "timeout" }, now);
    expect(state.status).toBe("failed");
    expect(state.attempts).toBe(6);
    expect(state.nextAttemptAt).toBeNull();
    expect(state.alert).toBe(true);
  });

  it("fails at once, and alerts, on a permanent error", () => {
    const state = afterAttempt(0, { ok: false, status: 422, error: "invalid to" }, now);
    expect(state).toMatchObject({ status: "failed", attempts: 1, alert: true });
  });
});

describe("helpers", () => {
  it("recognises bounce and complaint events only", () => {
    expect(isBounceEvent("email.bounced")).toBe(true);
    expect(isBounceEvent("email.complained")).toBe(true);
    expect(isBounceEvent("email.delivered")).toBe(false);
    expect(isBounceEvent(undefined)).toBe(false);
  });

  it("knows its templates", () => {
    expect(isTemplateId("test")).toBe(true);
    expect(isTemplateId("admin-password-reset")).toBe(true);
    expect(isTemplateId("newsletter")).toBe(false);
    expect(isTemplateId(3)).toBe(false);
  });

  it("D-8: numbers resend keys", () => {
    expect(resendKey("test:1", 2)).toBe("test:1#reenvio-2");
  });

  it("D-9: keeps 12 months", () => {
    expect(retentionCutoff(now).toISOString()).toBe("2025-12-06T12:00:00.000Z");
  });
});

describe("deliveryMode (CA-7, D-4)", () => {
  const ready = {
    VERCEL_ENV: "production",
    EMAIL_DELIVERY: "on",
    RESEND_API_KEY: "re_x",
    EMAIL_FROM: "Sijôu <hello@example.ch>",
  };

  it("CA-7: delivers only in production with everything set", () => {
    expect(deliveryMode(ready)).toBe("deliver");
  });

  it("CA-7: captures everywhere else", () => {
    expect(deliveryMode({ ...ready, VERCEL_ENV: "preview" })).toBe("capture");
    expect(deliveryMode({ ...ready, EMAIL_DELIVERY: undefined })).toBe("capture");
    expect(deliveryMode({ ...ready, RESEND_API_KEY: "" })).toBe("capture");
    expect(deliveryMode({ ...ready, EMAIL_FROM: undefined })).toBe("capture");
    expect(deliveryMode({})).toBe("capture");
  });
});
