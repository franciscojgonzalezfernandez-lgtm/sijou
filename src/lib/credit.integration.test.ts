import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import config from "@/payload.config";

import { CreditError, addMovement, adjustCredit, creditBalance, creditOf } from "./credit";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));

/** F-045 phase 1 against a real, migrated Postgres. */
const url = process.env.DATABASE_URL;
const tag = `credit-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const admin = { id: 1, email: "admin@example.test" };
let payload: Payload;
let n = 0;
const someone = () => `${tag}-${n++}@Example.com`;

describe.runIf(url)("the credit ledger in Postgres (F-045)", () => {
  beforeAll(async () => {
    payload = await getPayload({ config });
  });

  afterAll(async () => {
    await payload.db.destroy?.();
  });

  it("CA-1, CA-2, CA-9: adjustments add up per email, with reason, author and comment", async () => {
    const email = someone();
    expect(await adjustCredit(payload, admin, { email, amount: "10.50", comment: "Roto" })).toEqual(
      { balance: 1050 },
    );
    expect(
      await adjustCredit(payload, admin, { email, amount: "-0.50", comment: "Error" }),
    ).toEqual({ balance: 1000 });
    expect(await creditBalance(payload, email.toUpperCase())).toBe(1000);
    const { rows } = await payload.db.drizzle.execute<Record<string, unknown>>(
      sql`SELECT email, amount, reason, comment, author FROM credit_movements
          WHERE email = ${email.toLowerCase()} ORDER BY id`,
    );
    expect(
      rows.map((row) => [row.email, Number(row.amount), row.reason, row.comment, row.author]),
    ).toEqual([
      [email.toLowerCase(), 1050, "manual", "Roto", admin.email],
      [email.toLowerCase(), -50, "manual", "Error", admin.email],
    ]);
    const history = await creditOf(payload, email);
    expect(history.balance).toBe(1000);
    expect(history.movements.map((movement) => movement.amount)).toEqual([-50, 1050]);
  });

  it("D-3: never below 0, not even with two adjustments at once", async () => {
    const email = someone();
    await adjustCredit(payload, admin, { email, amount: "5", comment: "Abono" });
    const refused = await adjustCredit(payload, admin, {
      email,
      amount: "-6",
      comment: "Demasiado",
    }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(CreditError);
    expect((refused as CreditError).message).toMatch(/no puede quedar en negativo/);
    const both = await Promise.allSettled([
      payload.db.drizzle.transaction((tx) =>
        addMovement(tx, { email, amount: -400, reason: "purchase", author: "Sistema" }),
      ),
      payload.db.drizzle.transaction((tx) =>
        addMovement(tx, { email, amount: -400, reason: "purchase", author: "Sistema" }),
      ),
    ]);
    expect(both.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await creditBalance(payload, email)).toBe(100);
  });

  it("CA-1: a movement is never edited nor deleted", async () => {
    const email = someone();
    await adjustCredit(payload, admin, { email, amount: "1", comment: "x" });
    await expect(
      payload.db.drizzle.execute(
        sql`UPDATE credit_movements SET amount = 999 WHERE email = ${email.toLowerCase()}`,
      ),
    ).rejects.toThrow();
    await expect(
      payload.db.drizzle.execute(
        sql`DELETE FROM credit_movements WHERE email = ${email.toLowerCase()}`,
      ),
    ).rejects.toThrow();
    expect(await creditBalance(payload, email)).toBe(100);
  });

  it("refuses a bad adjustment without writing", async () => {
    const email = someone();
    const refused = await adjustCredit(payload, admin, { email, amount: "3" }).catch(
      (error: unknown) => error,
    );
    expect((refused as CreditError).errors.map((error) => error.path)).toEqual(["comment"]);
    expect(await creditBalance(payload, email)).toBe(0);
  });
});
