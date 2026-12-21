import { describe, expect, it } from "vitest";

import {
  ATTEMPT_LIMIT,
  canOpenPanel,
  checkEmailOnly,
  checkNewPassword,
  checkSignIn,
  checkSignUp,
  CHECKOUT_SESSION_LIMIT,
  isLimited,
  safeNext,
} from "./auth";

const form = (values: Record<string, string>) => (name: string) => values[name] ?? null;

describe("account forms (F-007)", () => {
  it("CA-4: signing in takes any non-empty password, untouched (older ones still work)", () => {
    expect(checkSignIn(form({ email: " Ana@Example.com ", password: " a " }))).toEqual({
      ok: true,
      value: { email: "ana@example.com", password: " a " },
    });
  });

  it("CA-4 (H-11): a new password has at least 12 characters, spaces and emoji count", () => {
    expect(checkNewPassword(form({ password: "x".repeat(11) }))).toEqual({
      ok: false,
      errors: { password: "tooShort" },
    });
    expect(checkNewPassword(form({ password: " ".repeat(12) }))).toEqual({
      ok: true,
      value: { password: " ".repeat(12) },
    });
    // Counted as characters, not UTF-16 units: 11 emoji are still too short.
    expect(checkNewPassword(form({ password: "🌿".repeat(11) }))).toEqual({
      ok: false,
      errors: { password: "tooShort" },
    });
    expect(checkNewPassword(form({ password: "x".repeat(1001) }))).toEqual({
      ok: false,
      errors: { password: "tooLong" },
    });
  });

  it("names every wrong field", () => {
    expect(checkSignIn(form({}))).toEqual({
      ok: false,
      errors: { email: "required", password: "required" },
    });
    expect(checkSignIn(form({ email: "nope", password: "x".repeat(1001) }))).toEqual({
      ok: false,
      errors: { email: "email", password: "tooLong" },
    });
    expect(checkEmailOnly(form({ email: `${"a".repeat(250)}@b.ch` }))).toEqual({
      ok: false,
      errors: { email: "tooLong" },
    });
    expect(checkEmailOnly(form({ email: "a@b.ch" }))).toEqual({
      ok: true,
      value: { email: "a@b.ch" },
    });
    expect(checkNewPassword(form({}))).toEqual({ ok: false, errors: { password: "required" } });
  });

  it("CA-2 (H-12): signs up with the email and an optional name, no password yet", () => {
    expect(checkSignUp(form({ email: " A@b.ch", name: " Ana " }))).toEqual({
      ok: true,
      value: { email: "a@b.ch", name: "Ana" },
    });
    expect(checkSignUp(form({ email: "", name: "x".repeat(101) }))).toEqual({
      ok: false,
      errors: { email: "required", name: "tooLong" },
    });
    expect(checkSignUp(form({ email: "a@b.ch", name: "x".repeat(101) }))).toEqual({
      ok: false,
      errors: { name: "tooLong" },
    });
  });
});

describe("after signing in", () => {
  it("only follows paths of this site", () => {
    expect(safeNext("/es/carrito", "/es/cuenta")).toBe("/es/carrito");
    for (const bad of [
      null,
      "https://evil.example",
      "//evil.example",
      "/\\evil",
      "/\t/evil.example",
      "/\n/evil.example",
      "/\r/evil.example",
      "/\u007f",
      "/admin",
      "/api/x",
      "/admin?x",
      "es",
    ]) {
      expect(safeNext(bad, "/es/cuenta")).toBe("/es/cuenta");
    }
    expect(safeNext("/administracion", "/es")).toBe("/administracion");
  });
});

describe("limits and roles", () => {
  it("CA-5: the fifth failure closes the window", () => {
    expect(isLimited(ATTEMPT_LIMIT - 1)).toBe(false);
    expect(isLimited(ATTEMPT_LIMIT)).toBe(true);
  });

  it("F-070 CA-2: checkout sessions have a wider limit of their own", () => {
    expect(isLimited(ATTEMPT_LIMIT, CHECKOUT_SESSION_LIMIT)).toBe(false);
    expect(isLimited(CHECKOUT_SESSION_LIMIT, CHECKOUT_SESSION_LIMIT)).toBe(true);
  });

  it("CA-6: only admins open the panel", () => {
    expect(canOpenPanel({ collection: "users" })).toBe(true);
    expect(canOpenPanel({ collection: "customers" })).toBe(false);
    expect(canOpenPanel(null)).toBe(false);
  });
});
