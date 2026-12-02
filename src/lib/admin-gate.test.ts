import { describe, expect, it } from "vitest";

import { adminLoginRedirect } from "./admin-gate";

const visit = (pathname: string, extra: Partial<Parameters<typeof adminLoginRedirect>[0]> = {}) =>
  adminLoginRedirect({
    method: "GET",
    pathname,
    search: "",
    hasSessionCookie: false,
    isRsc: false,
    ...extra,
  });

describe("adminLoginRedirect", () => {
  it("sends a visit without a session to the login page, keeping where it was going", () => {
    expect(visit("/admin")).toBe("/admin/login");
    expect(visit("/admin/")).toBe("/admin/login");
    expect(visit("/admin/collections/products", { search: "?page=2" })).toBe(
      "/admin/login?redirect=%2Fadmin%2Fcollections%2Fproducts%3Fpage%3D2",
    );
    expect(visit("/admin/globals/settings", { method: "HEAD" })).toBe(
      "/admin/login?redirect=%2Fadmin%2Fglobals%2Fsettings",
    );
  });

  it("leaves Payload's public pages alone", () => {
    for (const path of [
      "/admin/login",
      "/admin/logout",
      "/admin/logout-inactivity",
      "/admin/forgot",
      "/admin/reset/abc",
      "/admin/create-first-user",
      "/admin/unauthorized",
      "/admin/users/verify/abc",
    ]) {
      expect(visit(path), path).toBeNull();
    }
  });

  it("lets Payload decide when there is a cookie, on client navigations and on writes", () => {
    expect(visit("/admin", { hasSessionCookie: true })).toBeNull();
    expect(visit("/admin/collections/products", { isRsc: true })).toBeNull();
    expect(visit("/admin/collections/products", { method: "POST" })).toBeNull();
  });

  it("ignores paths outside the panel", () => {
    expect(visit("/administrar")).toBeNull();
    expect(visit("/es/admin")).toBeNull();
  });
});
