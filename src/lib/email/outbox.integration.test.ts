import { sql } from "@payloadcms/db-postgres";
import { drizzle } from "@payloadcms/db-postgres/drizzle/node-postgres";
import type { Payload } from "payload";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { MAX_ATTEMPTS, RETRY_DELAYS_MS, type SendResult } from "@/domain/email/outbox";
import { reportAlert } from "@/lib/observability";

import {
  EmailError,
  enqueueEmail,
  markBounced,
  processOutbox,
  purgeOld,
  renderStoredEmail,
  resendEmail,
} from "./outbox";
import type { EmailProvider, OutgoingEmail } from "./provider";

// Outside a request: nothing is sent on its own, the tests call processOutbox.
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/observability", () => ({ reportAlert: vi.fn() }));

/**
 * F-006 against a real, migrated Postgres: the transaction (CA-2), the unique key (CA-4), the
 * row claims with SKIP LOCKED and the retries (CA-3) cannot be checked in memory.
 */
const url = process.env.DATABASE_URL;
const db = drizzle({ connection: { connectionString: url ?? "", max: 10 } });
const payload = {
  db: { drizzle: db },
  findGlobal: () => Promise.resolve({ storeName: "Sijôu", contactEmail: "hola@example.com" }),
} as unknown as Payload;

let n = 0;
const key = () => `it-${Date.now()}-${n++}`;
const queue = (extra: Partial<Parameters<typeof enqueueEmail>[1]> = {}) =>
  enqueueEmail(payload, {
    key: key(),
    template: "test",
    locale: "de",
    to: "jane.doe@example.com",
    ...extra,
  });

function provider(answer: (email: OutgoingEmail) => SendResult | Promise<SendResult>) {
  const send = vi.fn((email: OutgoingEmail) => Promise.resolve(answer(email)));
  return { send } satisfies EmailProvider;
}

async function row(id: number) {
  const { rows } = await db.execute<Record<string, unknown>>(
    sql`SELECT * FROM emails WHERE id = ${id}`,
  );
  return rows[0];
}

describe.runIf(url)("email outbox in Postgres (F-006)", () => {
  beforeEach(async () => {
    // The scratch database's outbox belongs to these tests: start each one empty.
    await db.execute(sql`DELETE FROM emails`);
    vi.mocked(reportAlert).mockClear();
  });

  afterAll(async () => {
    await db.$client.end();
  });

  it("CA-2: an email queued in a transaction that rolls back is never there", async () => {
    const k = key();
    await expect(
      db.transaction(async (tx) => {
        await enqueueEmail(
          payload,
          { key: k, template: "test", locale: "es", to: "a@example.com" },
          tx,
        );
        throw new Error("order failed");
      }),
    ).rejects.toThrow("order failed");
    const { rows } = await db.execute(sql`SELECT id FROM emails WHERE idempotency_key = ${k}`);
    expect(rows).toHaveLength(0);
  });

  it("CA-4: the same key twice is one email", async () => {
    const k = key();
    const first = await queue({ key: k });
    const second = await queue({ key: k });
    expect(first.created).toBe(true);
    expect(second).toEqual({ id: first.id, created: false });
  });

  it("refuses bad input before touching the table", async () => {
    await expect(queue({ to: "not-an-email" })).rejects.toThrow("Invalid recipient");
    await expect(queue({ key: "" })).rejects.toThrow("1-300");
    await expect(queue({ template: "nope" as never })).rejects.toThrow("Unknown email template");
    await expect(queue({ locale: "fr" as never })).rejects.toThrow("Unknown email locale");
  });

  it("CA-5, CA-7: renders in the email's language and captures it", async () => {
    const { id } = await queue();
    const fake = provider(() => ({ ok: true, providerId: null, captured: true }));
    const result = await processOutbox(payload, { provider: fake });
    expect(result).toMatchObject({ processed: 1, captured: 1 });
    const sent = fake.send.mock.calls[0]![0];
    expect(sent.subject).toBe("Test-E-Mail von Sijôu");
    expect(sent.replyTo).toBe("hola@example.com");
    expect(sent.html).toContain('lang="de"');
    expect(await row(id)).toMatchObject({ status: "captured", subject: sent.subject });
  });

  it("CA-3: retries with backoff, then fails for good and alerts once", async () => {
    const { id } = await queue();
    const fake = provider(() => ({ ok: false, status: 503, error: "Resend 503" }));
    let now = new Date();
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const result = await processOutbox(payload, { provider: fake, now });
      expect(result.processed).toBe(1);
      // Not due yet a minute before the next retry.
      const delay = RETRY_DELAYS_MS[attempt - 1];
      if (delay !== undefined) {
        const early = new Date(now.getTime() + delay - 60_000);
        expect((await processOutbox(payload, { provider: fake, now: early })).processed).toBe(0);
        now = new Date(now.getTime() + delay);
      }
    }
    expect(fake.send).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(await row(id)).toMatchObject({ status: "failed", last_error: "Resend 503" });
    expect(reportAlert).toHaveBeenCalledTimes(1);
    const [kind, message] = vi.mocked(reportAlert).mock.calls[0]!;
    expect(kind).toBe("email-failed");
    expect(message).not.toContain("jane.doe");
  });

  it("CA-3: a 422 is permanent: failed after one attempt", async () => {
    const { id } = await queue();
    const fake = provider(() => ({ ok: false, status: 422, error: "Resend 422" }));
    expect(await processOutbox(payload, { provider: fake })).toMatchObject({ failed: 1 });
    expect(await row(id)).toMatchObject({ status: "failed" });
    expect(Number((await row(id))!.attempts)).toBe(1);
    expect(reportAlert).toHaveBeenCalledTimes(1);
  });

  it("F-070: a secret link is forgotten when sending gives up for good", async () => {
    const { id } = await enqueueEmail(payload, {
      key: key(),
      template: "admin-password-reset",
      locale: "es",
      to: "admin@example.test",
      data: { url: "https://shop.example/admin/reset/secret-token" },
      sensitive: true,
    });
    const fake = provider(() => ({ ok: false, status: 422, error: "Resend 422" }));
    await processOutbox(payload, { provider: fake });
    expect(await row(id)).toMatchObject({ status: "failed", data: null });
  });

  it("a worker that died mid-send leaves a lease that another worker takes over", async () => {
    const { id } = await queue();
    await db.execute(sql`
      UPDATE emails SET status = 'sending', locked_until = now() + interval '1 minute'
      WHERE id = ${id}`);
    const fake = provider(() => ({ ok: true, providerId: "re_1", captured: false }));
    expect((await processOutbox(payload, { provider: fake })).processed).toBe(0);
    const later = new Date(Date.now() + 2 * 60_000);
    expect(await processOutbox(payload, { provider: fake, now: later })).toMatchObject({
      sent: 1,
    });
    expect(await row(id)).toMatchObject({ status: "sent", provider_id: "re_1" });
  });

  it("two workers at once never send the same email twice (SKIP LOCKED)", async () => {
    const ids = await Promise.all(Array.from({ length: 12 }, () => queue()));
    const seen: number[] = [];
    const slow = provider(async (email) => {
      seen.push(email.id);
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { ok: true, providerId: null, captured: true };
    });
    const [a, b] = await Promise.all([
      processOutbox(payload, { provider: slow, limit: 8 }),
      processOutbox(payload, { provider: slow, limit: 8 }),
    ]);
    expect(a.processed + b.processed).toBe(12);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.sort((x, y) => x - y)).toEqual(ids.map((r) => r.id).sort((x, y) => x - y));
  });

  it("bounce: a bounced email is marked once and never retried", async () => {
    const { id } = await queue();
    await processOutbox(payload, {
      provider: provider(() => ({ ok: true, providerId: "re_bounce", captured: false })),
    });
    expect(await markBounced(payload, "re_bounce")).toBe(true);
    expect(await markBounced(payload, "re_bounce")).toBe(false);
    expect(await row(id)).toMatchObject({ status: "bounced" });
  });

  it("CA-6, D-8: a resend is a new pending email linked to the original", async () => {
    const { id } = await queue();
    await processOutbox(payload, {
      provider: provider(() => ({ ok: true, providerId: null, captured: true })),
    });
    const first = await resendEmail(payload, id, "admin@example.test");
    const second = await resendEmail(payload, id, "admin@example.test");
    const copy = await row(first.id);
    expect(copy).toMatchObject({
      status: "pending",
      resend_of_id: id,
      requested_by: "admin@example.test",
    });
    expect(String(copy!.idempotency_key)).toMatch(/#reenvio-1$/);
    expect(String((await row(second.id))!.idempotency_key)).toMatch(/#reenvio-2$/);
    await expect(resendEmail(payload, 999_999_999, null)).rejects.toThrow(EmailError);
  });

  it("D-6, F-070: a sensitive email is never shown, loses its body once captured and cannot be resent", async () => {
    const { id } = await enqueueEmail(payload, {
      key: key(),
      template: "admin-password-reset",
      locale: "es",
      to: "admin@example.test",
      data: { url: "https://shop.example/admin/reset/secret-token" },
      sensitive: true,
    });
    await expect(renderStoredEmail(payload, id)).rejects.toMatchObject({ status: 410 });
    await processOutbox(payload, {
      provider: provider(() => ({ ok: true, providerId: null, captured: true })),
    });
    expect((await row(id))!.data).toBeNull();
    await expect(renderStoredEmail(payload, id)).rejects.toMatchObject({ status: 410 });
    await expect(resendEmail(payload, id, null)).rejects.toMatchObject({ status: 400 });
  });

  it("D-9: deletes emails older than 12 months, keeps the rest", async () => {
    const old = await queue();
    const recent = await queue();
    await db.execute(sql`
      UPDATE emails SET created_at = now() - interval '400 days' WHERE id = ${old.id}`);
    expect(await purgeOld(payload)).toBe(1);
    expect(await row(old.id)).toBeUndefined();
    expect(await row(recent.id)).toBeDefined();
  });
});
