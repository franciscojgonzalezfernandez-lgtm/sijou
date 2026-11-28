import { describe, expect, it } from "vitest";

import {
  CART_CHANGE_EVENT,
  countFromEvent,
  notifyCartChange,
  readCartCount,
  toCartCount,
} from "./cart-count";

describe("cart count contract (F-020 CA-8)", () => {
  it("only whole numbers of 0 or more count", () => {
    expect(toCartCount(3)).toBe(3);
    expect(toCartCount("12")).toBe(12);
    expect(toCartCount(" 4 ")).toBe(4);
    expect(toCartCount("")).toBe(0);
    expect(toCartCount("abc")).toBe(0);
    expect(toCartCount(-2)).toBe(0);
    expect(toCartCount(1.5)).toBe(0);
    expect(toCartCount(undefined)).toBe(0);
  });

  it("reads the cookie among others; missing or bad values are 0", () => {
    expect(readCartCount("")).toBe(0);
    expect(readCartCount("NEXT_LOCALE=es; cart_count=5; other=x")).toBe(5);
    expect(readCartCount("cart_count=-1")).toBe(0);
    expect(readCartCount("cart_count=nope")).toBe(0);
    expect(readCartCount("my_cart_count=7")).toBe(0);
  });

  it("the event carries the count, and other events are ignored", () => {
    const target = new EventTarget();
    const seen: (number | null)[] = [];
    target.addEventListener(CART_CHANGE_EVENT, (event) => seen.push(countFromEvent(event)));
    notifyCartChange(3, target);
    notifyCartChange(-3, target);
    target.dispatchEvent(new CustomEvent(CART_CHANGE_EVENT, { detail: null }));
    expect(seen).toEqual([3, 0, 0]);
    expect(countFromEvent(new Event("click"))).toBeNull();
    expect(countFromEvent(new Event(CART_CHANGE_EVENT))).toBeNull();
  });
});
