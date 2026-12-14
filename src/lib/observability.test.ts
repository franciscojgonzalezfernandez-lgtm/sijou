import { beforeEach, describe, expect, it, vi } from "vitest";

const sentry = vi.hoisted(() => ({
  isInitialized: vi.fn(() => true),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  flush: vi.fn(() => Promise.resolve(true)),
}));
const next = vi.hoisted(() => ({ after: vi.fn() }));

vi.mock("@sentry/nextjs", () => sentry);
vi.mock("next/server", () => next);

import { captureError, reportAlert } from "./observability";

beforeEach(() => {
  vi.clearAllMocks();
  sentry.isInitialized.mockReturnValue(true);
  next.after.mockImplementation((task: () => unknown) => void task());
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("reportAlert (CA-3)", () => {
  it("CA-3: sends a fatal event tagged with the alert kind and flushes after the response", () => {
    reportAlert("stripe-webhook", "Webhook evt_1 failed", { eventId: "evt_1" });
    expect(sentry.captureMessage).toHaveBeenCalledWith("Webhook evt_1 failed", {
      level: "fatal",
      tags: { alert: "stripe-webhook" },
      extra: { eventId: "evt_1" },
    });
    expect(next.after).toHaveBeenCalledOnce();
    expect(sentry.flush).toHaveBeenCalledWith(2000);
  });

  it("CA-2: logs the alert scrubbed, and only logs it without Sentry", () => {
    sentry.isInitialized.mockReturnValue(false);
    reportAlert("email-failed", "Email to jane@example.com failed");
    expect(console.error).toHaveBeenCalledWith("[alert:email-failed] Email to [email] failed");
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });

  it("flushes right away outside a request, and never throws if Sentry is down", async () => {
    next.after.mockImplementation(() => {
      throw new Error("after() outside a request scope");
    });
    sentry.flush.mockReturnValueOnce(Promise.reject(new Error("unreachable")));
    expect(() => reportAlert("stripe-webhook", "x")).not.toThrow();
    await Promise.resolve();
    expect(sentry.flush).toHaveBeenCalledOnce();
  });
});

describe("captureError", () => {
  it("sends handled errors to Sentry, with extra data when given", () => {
    const error = new Error("boom");
    captureError(error, { step: "queue" });
    captureError(error);
    expect(sentry.captureException).toHaveBeenNthCalledWith(1, error, {
      extra: { step: "queue" },
    });
    expect(sentry.captureException).toHaveBeenNthCalledWith(2, error, undefined);
  });

  it("CA-2: without Sentry, logs the error scrubbed", () => {
    sentry.isInitialized.mockReturnValue(false);
    captureError(new Error("no stock for bob@example.com"));
    expect(console.error).toHaveBeenCalledWith("Error: no stock for [email]");
    expect(sentry.captureException).not.toHaveBeenCalled();
  });
});
