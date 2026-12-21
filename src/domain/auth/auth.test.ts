import { describe, expect, it } from "vitest";

import {
  ATTEMPT_LIMIT,
  canOpenPanel,
  checkEmailOnly,
  checkNewPassword,
  checkSignIn,
  checkSignUp,
  isLimited,
  safeNext,
} from "./auth";

const form = (values: Record<string, string>) => (name: string) => values[name] ?? null;

describe("account forms (F-007)", () => {
  it("CA-4: any non-empty password is fine, untouched", () => {
    expect(checkSignIn(form({ email: " Ana@Example.com ", password: " a " }))).toEqual({
      ok: true,
      value: { email: "ana@example.com", password: " a " },
    });
    expect(checkNewPassword(form({ password: "1" }))).toEqual({
      ok: true,
      value: { password: "1" },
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

  it("signs up with an optional name", () => {
    expect(checkSignUp(form({ email: "a@b.ch", password: "p", name: " Ana " }))).toEqual({
      ok: true,
      value: { email: "a@b.ch", password: "p", name: "Ana" },
    });
    expect(checkSignUp(form({ email: "", password: "", name: "x".repeat(101) }))).toEqual({
      ok: false,
      errors: { email: "required", password: "required", name: "tooLong" },
    });
    expect(checkSignUp(form({ email: "a@b.ch", password: "p", name: "x".repeat(101) }))).toEqual({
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

  it("CA-6: only admins open the panel", () => {
    expect(canOpenPanel({ collection: "users" })).toBe(true);
    expect(canOpenPanel({ collection: "customers" })).toBe(false);
    expect(canOpenPanel(null)).toBe(false);
  });
});
