import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createStamp, LIMIT_PER_HOUR } from "@/domain/contact/spam";
import { serverEnv } from "@/env";
import config from "@/payload.config";

import { sendContact } from "./contact-actions";

const ip = vi.hoisted(() => ({ value: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: () => Promise.resolve(new Headers({ "x-forwarded-for": ip.value })),
}));
vi.mock("@/lib/settings", () => ({
  getSettings: () => Promise.resolve({ contactEmail: "tienda@example.com" }),
}));

/** F-052 against a real, migrated Postgres: the two queued emails and the limit per IP. */
const tag = `contact${Date.now()}${Math.floor(Math.random() * 1e6)}`;
let payload: Payload;

function form(values: Record<string, string> = {}): FormData {
  const data = new FormData();
  const stamp = createStamp(serverEnv().PAYLOAD_SECRET, new Date(Date.now() - 10_000));
  const fields = {
    locale: "de",
    stamp,
    website: "",
    name: "Ana",
    email: `${tag}@example.com`,
    order: "",
    subject: "product",
    message: "Ist die Creme vegan?",
    ...values,
  };
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

const queued = async () =>
  (
    await payload.db.drizzle.execute<{
      template: string;
      to: string;
      locale: string;
      data: unknown;
    }>(
      sql`SELECT template, "to", locale, data FROM emails
          WHERE data->>'email' = ${`${tag}@example.com`} OR "to" = ${`${tag}@example.com`}
          ORDER BY id`,
    )
  ).rows;

beforeAll(async () => {
  payload = await getPayload({ config });
});

afterAll(async () => {
  await payload.db.drizzle.execute(
    sql`DELETE FROM emails WHERE data->>'email' = ${`${tag}@example.com`}
        OR "to" = ${`${tag}@example.com`}`,
  );
  await payload.destroy();
});

describe("contact form (F-052)", () => {
  it("CA-4, CA-6: queues the message for the shop and the acknowledgement, nothing else", async () => {
    ip.value = `${tag}-a`;
    expect(await sendContact({ status: "idle" }, form())).toEqual({ status: "sent" });
    const rows = await queued();
    expect(rows).toMatchObject([
      {
        template: "contact-message",
        to: "tienda@example.com",
        locale: "es",
        data: { name: "Ana", subject: "product", locale: "de", order: null },
      },
      { template: "contact-received", to: `${tag}@example.com`, locale: "de" },
    ]);
    // D-3: the IP only as a keyed hash.
    expect(JSON.stringify(rows)).not.toContain(`${tag}-a`);
  });

  it("CA-3: a bot is told it worked and nothing is queued", async () => {
    ip.value = `${tag}-b`;
    const before = (await queued()).length;
    expect(await sendContact({ status: "idle" }, form({ website: "x" }))).toEqual({
      status: "sent",
    });
    expect(await sendContact({ status: "idle" }, form({ stamp: "1.forged" }))).toEqual({
      status: "sent",
    });
    expect((await queued()).length).toBe(before);
  });

  it("CA-5: says which fields are wrong", async () => {
    ip.value = `${tag}-c`;
    expect(await sendContact({ status: "idle" }, form({ email: "nope", message: "" }))).toEqual({
      status: "invalid",
      errors: { email: "invalid", message: "required" },
    });
  });

  it("CA-3: stops the same IP after the hourly limit", async () => {
    ip.value = `${tag}-d`;
    for (let sent = 0; sent < LIMIT_PER_HOUR; sent += 1) {
      expect(await sendContact({ status: "idle" }, form())).toEqual({ status: "sent" });
    }
    expect(await sendContact({ status: "idle" }, form())).toEqual({ status: "limited" });
    ip.value = `${tag}-e`;
    expect(await sendContact({ status: "idle" }, form())).toEqual({ status: "sent" });
  });
});
