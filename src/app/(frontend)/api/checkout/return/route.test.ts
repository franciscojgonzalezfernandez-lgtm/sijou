import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EMPTY_CART } from "@/domain/cart/cart";

const state = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  outcome: "paid",
  customer: null as { id: string } | null,
  saveAccountCart: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) =>
        state.jar.has(name) ? { name, value: state.jar.get(name) } : undefined,
      delete: ({ name }: { name: string }) => state.jar.delete(name),
    }),
}));
vi.mock("@/i18n/navigation", () => ({ getPathname: ({ href }: { href: string }) => href }));
vi.mock("@/lib/cart", () => ({ CART_COOKIE: "cart" }));
vi.mock("@/lib/checkout", () => ({
  CHECKOUT_COOKIE: "checkout",
  checkoutSummary: () => Promise.resolve({ outcome: state.outcome }),
}));
vi.mock("@/lib/stripe", () => ({ paymentsMode: () => "test" }));
vi.mock("@/lib/auth/customer", () => ({
  SESSION_COOKIES: ["session"],
  currentCustomer: () => Promise.resolve(state.customer),
  saveAccountCart: state.saveAccountCart,
}));

import { GET } from "./route";

const back = () =>
  GET(new NextRequest("https://shop.test/api/checkout/return?locale=es&session_id=cs_test_1"));

describe("the return from the payment (F-032 CA-7, CA-8; F-033 CA-9)", () => {
  beforeEach(() => {
    state.jar = new Map([
      ["cart", "x"],
      ["checkout", "cs_test_1"],
    ]);
    state.outcome = "paid";
    state.customer = null;
    state.saveAccountCart.mockReset();
  });

  it("empties the browser's cart, and touches no account for a guest", async () => {
    const response = await back();
    expect(response.headers.get("location")).toContain("/checkout/confirmation?session_id=");
    expect(state.jar.has("cart")).toBe(false);
    expect(state.saveAccountCart).not.toHaveBeenCalled();
  });

  it("empties the account's cart too, so that signing in again does not bring it back", async () => {
    state.jar.set("session", "s");
    state.customer = { id: "u1" };
    await back();
    expect(state.saveAccountCart).toHaveBeenCalledExactlyOnceWith("u1", EMPTY_CART);
  });

  it("clears nothing from a pasted link or an unfinished payment", async () => {
    state.jar.set("session", "s");
    state.customer = { id: "u1" };
    state.jar.set("checkout", "cs_test_other");
    await back();
    state.jar.set("checkout", "cs_test_1");
    state.outcome = "open";
    expect((await back()).headers.get("location")).toBe("https://shop.test/cart");
    expect(state.jar.has("cart")).toBe(true);
    expect(state.saveAccountCart).not.toHaveBeenCalled();
  });
});
