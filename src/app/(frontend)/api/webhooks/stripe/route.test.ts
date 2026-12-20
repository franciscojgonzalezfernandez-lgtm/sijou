import Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "whsec_route_test_only";
interface State {
  secret: string | undefined;
  mode: string;
  handle: ReturnType<typeof vi.fn>;
  alert: ReturnType<typeof vi.fn>;
}
const state = vi.hoisted<State>(() => ({
  secret: "whsec_route_test_only",
  mode: "test",
  handle: vi.fn(),
  alert: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: () => Promise.resolve() }));
vi.mock("@payload-config", () => ({ default: {} }));
vi.mock("payload", () => ({ getPayload: () => Promise.resolve({}) }));
vi.mock("@/env", () => ({ serverEnv: () => ({ STRIPE_WEBHOOK_SECRET: state.secret }) }));
vi.mock("@/lib/observability", () => ({ reportAlert: state.alert }));
vi.mock("@/lib/orders", () => ({ handleStripeEvent: state.handle }));
vi.mock("@/lib/stripe", async () => {
  const { default: Sdk } = await import("stripe");
  const client = new Sdk("sk_test_route_test_only");
  return { paymentsMode: () => state.mode, stripeClient: () => client };
});

const { POST } = await import("./route");
const signer = new Stripe("sk_test_route_test_only");

const body = (type = "checkout.session.completed") =>
  JSON.stringify({ id: "evt_1", object: "event", type, data: { object: { id: "cs_test_1" } } });

function call(payload: string, signature?: string | null) {
  const headers = new Headers();
  if (signature) headers.set("stripe-signature", signature);
  return POST(
    new Request("https://shop.test/api/webhooks/stripe", {
      method: "POST",
      body: payload,
      headers,
    }) as never,
  );
}

const signed = (payload: string, over: { secret?: string; timestamp?: number } = {}) =>
  signer.webhooks.generateTestHeaderString({
    payload,
    secret: over.secret ?? SECRET,
    timestamp: over.timestamp,
  });

describe("POST /api/webhooks/stripe (F-033)", () => {
  beforeEach(() => {
    state.secret = SECRET;
    state.mode = "test";
    state.handle.mockReset().mockResolvedValue({ result: "created" });
    state.alert.mockReset();
  });

  it("CA-1: answers 400 without a signature, with a bad one, a changed body or a stale one", async () => {
    const payload = body();
    expect((await call(payload)).status).toBe(400);
    expect((await call(payload, "t=1,v1=bad")).status).toBe(400);
    expect((await call(payload, signed(payload, { secret: "whsec_other" }))).status).toBe(400);
    expect((await call(`${payload} `, signed(payload))).status).toBe(400);
    const old = Math.floor(Date.now() / 1000) - 3600;
    expect((await call(payload, signed(payload, { timestamp: old }))).status).toBe(400);
    expect(state.handle).not.toHaveBeenCalled();
  });

  it("hands a signed checkout event to the order code and answers 200", async () => {
    const payload = body();
    const response = await call(payload, signed(payload));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true, result: "created" });
    expect(state.handle).toHaveBeenCalledOnce();
    expect(state.handle.mock.calls[0]?.[1]).toMatchObject({ id: "evt_1" });
  });

  it("answers 200 to a signed event it does not handle, without touching anything", async () => {
    const payload = body("payment_intent.succeeded");
    const response = await call(payload, signed(payload));
    expect(response.status).toBe(200);
    expect(state.handle).not.toHaveBeenCalled();
  });

  it("CA-8: answers 500 and raises an alert when the order could not be written", async () => {
    state.handle.mockRejectedValue(new Error("database is down"));
    const payload = body();
    expect((await call(payload, signed(payload))).status).toBe(500);
    expect(state.alert).toHaveBeenCalledWith(
      "stripe-webhook",
      expect.stringContaining("evt_1"),
      expect.objectContaining({ error: "database is down" }),
    );
    state.handle.mockRejectedValue("plain failure");
    expect((await call(payload, signed(payload))).status).toBe(500);
  });

  it("answers 503 where payments are not configured", async () => {
    const payload = body();
    state.secret = undefined;
    expect((await call(payload, signed(payload))).status).toBe(503);
    state.secret = SECRET;
    state.mode = "off";
    expect((await call(payload, signed(payload))).status).toBe(503);
  });
});
