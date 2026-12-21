import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ATTEMPT_LIMIT } from "@/domain/auth/auth";
import { type Cart, parseCart, serializeCart } from "@/domain/cart/cart";
import config from "@/payload.config";

import {
  type AccountState,
  requestReset,
  resendVerification,
  resetPassword,
  signIn,
  signOut,
  signUp,
  verifyEmail,
} from "./account-actions";

/** The request: its IP and the cookies the actions read and write. */
const request = vi.hoisted(() => ({
  ip: "",
  jar: new Map<string, string>(),
  redirects: [] as string[],
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  redirect: (url: string) => {
    request.redirects.push(url);
  },
}));
const nextHeaders = vi.hoisted(() => () => {
  const jar = () => ({
    get: (name: string) => {
      const value = request.jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    getAll: () => [...request.jar].map(([name, value]) => ({ name, value })),
    has: (name: string) => request.jar.has(name),
    set: (name: string, value: string, options?: { maxAge?: number }) => {
      if (options?.maxAge === 0 || value === "") request.jar.delete(name);
      else request.jar.set(name, value);
    },
    delete: (name: string | { name: string }) =>
      request.jar.delete(typeof name === "string" ? name : name.name),
  });
  return {
    cookies: () => Promise.resolve(jar()),
    headers: () =>
      Promise.resolve(
        new Headers({
          "x-forwarded-for": request.ip,
          cookie: [...request.jar].map(([name, value]) => `${name}=${value}`).join("; "),
        }),
      ),
  };
});
// Better Auth's Next.js plugin imports the module with its extension.
vi.mock("next/headers", () => nextHeaders());
vi.mock("next/headers.js", () => nextHeaders());

/** F-007 against a real, migrated Postgres: Better Auth, the outbox and the attempts log. */
const tag = `auth${Date.now()}${Math.floor(Math.random() * 1e6)}`;
const email = (name: string) => `${tag}-${name}@example.com`;
let payload: Payload;

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries({ locale: "es", ...values })) data.set(key, value);
  return data;
}

const idle: AccountState = { status: "idle" };

/** The account emails queued for an address, oldest first. */
async function emailsTo(to: string) {
  const { rows } = await payload.db.drizzle.execute<{
    template: string;
    locale: string;
    data: { url?: string } | null;
    sensitive: boolean;
  }>(sql`SELECT template, locale, data, sensitive FROM emails WHERE "to" = ${to} ORDER BY id`);
  return rows;
}

const tokenOf = (url: string | undefined) => new URL(url ?? "http://x").searchParams.get("token");

const sessionCookie = () => [...request.jar.keys()].find((name) => name.endsWith("session_token"));

/** A verified account, signed out, ready to sign in with. */
async function verifiedAccount(name: string, password: string, locale = "es") {
  expect(await signUp(idle, form({ locale, name: "Ana", email: email(name), password }))).toEqual({
    status: "sent",
  });
  const [verify] = await emailsTo(email(name));
  await verifyEmail(idle, form({ locale, token: tokenOf(verify?.data?.url) ?? "" }));
  request.jar.clear();
  request.redirects.length = 0;
}

beforeAll(async () => {
  payload = await getPayload({ config });
});

beforeEach(() => {
  request.jar.clear();
  request.redirects.length = 0;
  request.ip = `${tag}-${Math.random()}`;
});

afterAll(async () => {
  await payload.db.drizzle.execute(sql`DELETE FROM emails WHERE "to" LIKE ${`${tag}-%`}`);
  await payload.db.drizzle.execute(sql`DELETE FROM auth_user WHERE email LIKE ${`${tag}-%`}`);
  await payload.destroy();
});

describe("customer accounts (F-007)", () => {
  it("CA-2, CA-4: a sign-up queues a verification link in the active language and waits for it", async () => {
    expect(
      await signUp(idle, form({ locale: "de", name: "", email: email("new"), password: "a" })),
    ).toEqual({ status: "sent" });
    const [verify, ...rest] = await emailsTo(email("new"));
    expect(rest).toEqual([]);
    expect(verify).toMatchObject({ template: "account-verify", locale: "de", sensitive: true });
    expect(verify?.data?.url).toMatch(/\/de\/konto\/bestaetigen\?token=/);

    const { rows } = await payload.db.drizzle.execute<{ verified: boolean; password: string }>(
      sql`SELECT u.email_verified AS verified, a.password FROM auth_user u
          JOIN auth_account a ON a.user_id = u.id WHERE u.email = ${email("new")}`,
    );
    expect(rows[0]?.verified).toBe(false);
    // CA-4: a one-letter password is accepted, and stored as a hash.
    expect(rows[0]?.password).not.toBe("a");
    expect(rows[0]?.password.length).toBeGreaterThan(20);

    expect(await signIn(idle, form({ email: email("new"), password: "a" }))).toEqual({
      status: "unverified",
    });
    expect(sessionCookie()).toBeUndefined();

    await verifyEmail(idle, form({ locale: "de", token: tokenOf(verify?.data?.url) ?? "" }));
    expect(request.redirects).toEqual(["/de/konto?verified=1"]);
    const { rows: after } = await payload.db.drizzle.execute<{ verified: boolean }>(
      sql`SELECT email_verified AS verified FROM auth_user WHERE email = ${email("new")}`,
    );
    expect(after[0]?.verified).toBe(true);
  });

  it("edge case: a broken link is refused and a new one can be asked for", async () => {
    expect(await verifyEmail(idle, form({ token: "not-a-token" }))).toEqual({
      status: "expired",
    });
    expect(await resendVerification(idle, form({ email: email("nobody") }))).toEqual({
      status: "sent",
    });
    expect(await emailsTo(email("nobody"))).toEqual([]);
  });

  it("D-6: signing up with a known email answers the same and warns the owner", async () => {
    await verifiedAccount("known", "first");
    expect(
      await signUp(idle, form({ name: "Eve", email: email("known"), password: "other" })),
    ).toEqual({ status: "sent" });
    expect((await emailsTo(email("known"))).map((row) => row.template)).toEqual([
      "account-verify",
      "account-exists",
    ]);
    // The owner's password did not change.
    expect(await signIn(idle, form({ email: email("known"), password: "other" }))).toEqual({
      status: "wrong",
    });
  });

  it("CA-1, CA-9, D-9: signing in opens a session and joins the guest cart to the account's", async () => {
    await verifiedAccount("cart", "secret");
    const { rows } = await payload.db.drizzle.execute<{ id: string }>(
      sql`SELECT id FROM auth_user WHERE email = ${email("cart")}`,
    );
    const userId = rows[0]!.id;
    const cart = (lines: [number, number][]): Cart => ({
      lines: lines.map(([variantId, quantity]) => ({ variantId, quantity, seenPrice: 1000 })),
      country: null,
      packaging: null,
    });
    await payload.db.drizzle.execute(
      sql`UPDATE auth_user SET cart = ${serializeCart(cart([[1, 2]]))} WHERE id = ${userId}`,
    );
    request.jar.set(
      "cart",
      serializeCart(
        cart([
          [1, 1],
          [2, 3],
        ]),
      ),
    );

    await signIn(idle, form({ email: email("cart"), password: "secret", next: "/es/carrito" }));
    expect(request.redirects).toEqual(["/es/carrito"]);
    expect(sessionCookie()).toBeDefined();
    const merged = parseCart(request.jar.get("cart"));
    expect(merged.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ variantId: 1, quantity: 3 }),
        expect.objectContaining({ variantId: 2, quantity: 3 }),
      ]),
    );
    const { rows: saved } = await payload.db.drizzle.execute<{ cart: string }>(
      sql`SELECT cart FROM auth_user WHERE id = ${userId}`,
    );
    expect(parseCart(saved[0]?.cart)).toEqual(merged);

    // CA-6: the customer's session is nobody to Payload.
    const cookie = [...request.jar].map(([name, value]) => `${name}=${value}`).join("; ");
    const { user } = await payload.auth({ headers: new Headers({ cookie }) });
    expect(user).toBeNull();

    await signOut(form({}));
    expect(request.jar.has("cart")).toBe(false);
    const { rows: sessions } = await payload.db.drizzle.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM auth_session WHERE user_id = ${userId}`,
    );
    expect(sessions[0]?.count).toBe(0);
  });

  it("a session keeps no IP address or browser in clear (constitution VI)", async () => {
    await verifiedAccount("privacy", "secret");
    await signIn(idle, form({ email: email("privacy"), password: "secret" }));
    const { rows } = await payload.db.drizzle.execute<{ ip: string | null; agent: string | null }>(
      sql`SELECT s.ip_address AS ip, s.user_agent AS agent FROM auth_session s
          JOIN auth_user u ON u.id = s.user_id WHERE u.email = ${email("privacy")}`,
    );
    expect(rows).toEqual([{ ip: null, agent: null }]);
  });

  it("CA-5: after 5 failures in 15 minutes the account is locked, whatever the IP", async () => {
    await verifiedAccount("locked", "right");
    for (let attempt = 0; attempt < ATTEMPT_LIMIT; attempt += 1) {
      request.ip = `${tag}-ip-${attempt}`;
      expect(await signIn(idle, form({ email: email("locked"), password: "wrong" }))).toEqual({
        status: "wrong",
      });
    }
    request.ip = `${tag}-ip-fresh`;
    expect(await signIn(idle, form({ email: email("locked"), password: "right" }))).toEqual({
      status: "limited",
    });
    const { rows } = await payload.db.drizzle.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM auth_attempts WHERE key LIKE ${`%${tag}%`}`,
    );
    // D-7: neither the IP nor the email is stored in clear.
    expect(rows[0]?.count).toBe(0);
  });

  it("CA-5: and an IP with 5 failures is stopped, whatever the account", async () => {
    request.ip = `${tag}-ip-shared`;
    for (let attempt = 0; attempt < ATTEMPT_LIMIT; attempt += 1) {
      await signIn(idle, form({ email: email(`ghost${attempt}`), password: "x" }));
    }
    expect(await signIn(idle, form({ email: email("ghost-next"), password: "x" }))).toEqual({
      status: "limited",
    });
  });

  it("F-070 CA-2: sign-ups and emails to one address are limited, whatever the IP", async () => {
    for (let attempt = 0; attempt < ATTEMPT_LIMIT; attempt += 1) {
      request.ip = `${tag}-flood-${attempt}`;
      expect(
        await signUp(idle, form({ name: "Eve", email: email("flooded"), password: "p" })),
      ).toEqual({ status: "sent" });
    }
    request.ip = `${tag}-flood-fresh`;
    expect(
      await signUp(idle, form({ name: "Eve", email: email("flooded"), password: "p" })),
    ).toEqual({ status: "limited" });
    expect(await requestReset(idle, form({ email: email("flooded") }))).toEqual({
      status: "limited",
    });
    // One verification email, then «you already have an account» for each repeat.
    expect(await emailsTo(email("flooded"))).toHaveLength(ATTEMPT_LIMIT);
    // Another address from that IP still works: the limit is per address and per IP.
    expect(await signUp(idle, form({ name: "Ana", email: email("other"), password: "p" }))).toEqual(
      { status: "sent" },
    );
  });

  it("CA-3, D-5: a reset link works once, for an hour, and closes every session", async () => {
    await verifiedAccount("reset", "old");
    expect(await requestReset(idle, form({ email: email("reset") }))).toEqual({ status: "sent" });
    expect(await requestReset(idle, form({ email: email("nobody-reset") }))).toEqual({
      status: "sent",
    });
    expect(await emailsTo(email("nobody-reset"))).toEqual([]);
    const reset = (await emailsTo(email("reset"))).find((row) => row.template === "account-reset");
    expect(reset).toMatchObject({ locale: "es", sensitive: true });
    expect(reset?.data?.url).toMatch(/\/es\/cuenta\/nueva-contrasena\?token=/);
    const token = tokenOf(reset?.data?.url) ?? "";

    expect(await resetPassword(idle, form({ token, password: "new" }))).toEqual({
      status: "done",
    });
    expect(await resetPassword(idle, form({ token, password: "again" }))).toEqual({
      status: "expired",
    });
    expect(await signIn(idle, form({ email: email("reset"), password: "old" }))).toEqual({
      status: "wrong",
    });
    await signIn(idle, form({ email: email("reset"), password: "new" }));
    expect(sessionCookie()).toBeDefined();

    // An hour later the link is dead.
    request.jar.clear();
    await requestReset(idle, form({ email: email("reset") }));
    const late = (await emailsTo(email("reset"))).filter((row) => row.template === "account-reset");
    const lateToken = tokenOf(late.at(-1)?.data?.url) ?? "";
    await payload.db.drizzle.execute(
      sql`UPDATE auth_verification SET expires_at = now() - interval '1 minute'
          WHERE identifier = ${`reset-password:${lateToken}`}`,
    );
    expect(await resetPassword(idle, form({ token: lateToken, password: "late" }))).toEqual({
      status: "expired",
    });
  });

  it("CA-4, CA-10: empty or malformed fields come back with their errors", async () => {
    expect(await signIn(idle, form({ email: "nope", password: "" }))).toEqual({
      status: "invalid",
      errors: { email: "email", password: "required" },
    });
    expect(await resetPassword(idle, form({ token: "x", password: "" }))).toEqual({
      status: "invalid",
      errors: { password: "required" },
    });
  });
});
