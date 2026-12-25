import { sql } from "@payloadcms/db-postgres";
import { getPayload, type Payload } from "payload";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Choice } from "@/domain/orders/reservation-choices";
import type { PaidSession } from "@/domain/orders/orders";
import type { StripeRefund } from "@/domain/orders/refunds";
import { expiryDay, expiryTimestamp, zurichToday } from "@/domain/stock/lots";
import { addDays } from "@/domain/stock/move";
import config from "@/payload.config";

import { deleteAccount } from "./account-data";
import { siteOrigin } from "./checkout";
import { addMovement, creditBalance } from "./credit";
import { ordersByEmail } from "./my-orders";
import { handleStripeEvent, type StripeApi } from "./orders";
import {
  choiceOfLine,
  chooseReservation,
  linesAtRisk,
  notifyOverdue,
  readChoice,
  setNewDate,
} from "./reservation-choices";
import { reservationQueue } from "./reservation-panel";
import { receiveLot } from "./stock";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));
const alerts = vi.hoisted(() => ({ reportAlert: vi.fn() }));
vi.mock("./observability", () => ({ reportAlert: alerts.reportAlert, captureError: vi.fn() }));

/** F-061 against a real, migrated Postgres. */
const tag = `rch${Date.now()}${Math.floor(Math.random() * 1e6)}`;
const admin = { id: 1, email: "admin@example.test" };
const today = zurichToday();
const LATE = addDays(today, -1);
let payload: Payload;
let n = 0;

async function variant(units = 0): Promise<number> {
  const product = await payload.create({
    collection: "products",
    locale: "es",
    data: { name: `${tag} ${n}`, slug: `${tag}-${n++}`, status: "draft" } as never,
    overrideAccess: true,
  });
  const doc = await payload.create({
    collection: "variants",
    data: { product: product.id, sku: `${tag}-${n++}`, price: 10, active: true },
    overrideAccess: true,
  });
  if (units > 0) await lot(doc.id, units);
  return doc.id;
}

const lot = (variantId: number, quantity: number) =>
  receiveLot(payload, admin, { variantId, code: `L${n++}`, quantity });

interface Line {
  variant: number;
  unit: number;
  quantity?: number;
  packaging?: boolean;
}

/** One reservation, paid as F-060 does, whose latest date is then moved to `until`. */
async function reserved(
  lines: Line[],
  { shipping = 790, credit = 0, until = LATE, refuse = false } = {},
) {
  const id = `cs_test_${tag}_${n++}`;
  const email = `${id}@example.com`.toLowerCase();
  if (credit > 0) {
    await payload.db.drizzle.transaction((tx) =>
      addMovement(tx, { email, amount: credit, reason: "manual", author: "t", comment: "t" }),
    );
  }
  const items = lines.map(({ variant: variantId, unit, quantity = 1, packaging }) => ({
    description: `Line ${variantId}`,
    quantity,
    amount_total: unit * quantity,
    amount_discount: 0,
    price: {
      unit_amount: unit,
      product: {
        metadata: {
          kind: packaging ? "packaging" : "product",
          variant: String(variantId),
          original: String(unit),
          ...(packaging ? {} : { pool: "reserve", until: "2099-04-01", name: `Line ${variantId}` }),
        },
      },
    },
  }));
  if (credit > 0) {
    items.push({
      description: "Schweiz",
      quantity: 1,
      amount_total: shipping,
      amount_discount: 0,
      price: { unit_amount: shipping, product: { metadata: { kind: "shipping" } as never } },
    });
    let left = credit;
    for (const item of items) {
      item.amount_discount = Math.min(left, item.amount_total);
      item.amount_total -= item.amount_discount;
      left -= item.amount_discount;
    }
  }
  const worth = lines.reduce((sum, line) => sum + line.unit * (line.quantity ?? 1), shipping);
  const session: PaidSession & { payment_status: string } = {
    id,
    payment_status: "paid",
    payment_intent: worth === credit ? null : `pi_${id}`,
    amount_total: worth - credit,
    currency: "chf",
    metadata: {
      cart: "c".repeat(32),
      site: siteOrigin(),
      locale: "de",
      zone: "Schweiz",
      ...(credit > 0 ? { credit: String(credit), credit_email: email } : {}),
    },
    customer_details: { email, name: "Ana Muster" },
    collected_information: {
      shipping_details: {
        name: "Ana Muster",
        address: { line1: "Bahnhofweg 9", postal_code: "3000", city: "Bern", country: "CH" },
      },
    },
    custom_fields: [],
    total_details: { amount_shipping: credit > 0 ? 0 : shipping },
  };
  const refunds: StripeRefund[] = [];
  const keys: string[] = [];
  const state = { refuse };
  const stripe: StripeApi = {
    retrieveSession: () => Promise.resolve(session),
    lineItems: () => Promise.resolve(items),
    refund: (params, key) => {
      keys.push(key);
      if (state.refuse) return Promise.reject(new Error("Stripe is down"));
      const refund = { id: `re_${tag}_${n++}`, status: "succeeded", ...params };
      refunds.push(refund);
      return Promise.resolve(refund);
    },
    refunds: () => Promise.resolve(refunds),
  };
  const event = {
    id: `evt_${tag}_${n++}`,
    type: "checkout.session.completed",
    data: { object: session },
  };
  await handleStripeEvent(payload, event, stripe);
  const db = payload.db.drizzle;
  const { rows } = await db.execute<{ id: number; number: string }>(
    sql`SELECT id, number FROM orders WHERE stripe_session_id = ${id}`,
  );
  const orderId = Number(rows[0]!.id);
  await db.execute(sql`
    UPDATE orders_lines SET reserved_until = ${expiryTimestamp(until)}
    WHERE _parent_id = ${orderId} AND kind = 'product'`);
  const linesOf = async () =>
    (
      await db.execute<{ id: string; status: string; until: string | Date | null }>(sql`
        SELECT id, status, reserved_until AS until FROM orders_lines
        WHERE _parent_id = ${orderId} ORDER BY _order`)
    ).rows;
  return {
    orderId,
    number: rows[0]!.number,
    email,
    stripe,
    refunds,
    keys,
    state,
    lines: await linesOf(),
    statuses: async () => (await linesOf()).map((line) => line.status),
    until: async () => {
      const value = (await linesOf())[0]!.until;
      return value === null ? null : expiryDay(new Date(value).toISOString());
    },
    order: async () => {
      const found = await db.execute<{ status: string; refunded: string }>(
        sql`SELECT status, refunded FROM orders WHERE id = ${orderId}`,
      );
      return { status: found.rows[0]!.status, refunded: Number(found.rows[0]!.refunded) };
    },
    emails: async (template: string) =>
      (
        await db.execute<{ data: Record<string, string>; to: string }>(sql`
          SELECT data, "to" FROM emails
          WHERE order_id = ${orderId} AND template = ${template} ORDER BY id`)
      ).rows,
    choose: (token: string, choice: Choice, email: string | null = null) =>
      chooseReservation(payload, token, choice, { email, stripe }),
  };
}

type Reserved = Awaited<ReturnType<typeof reserved>>;

/** The secret in the first line's email, once the daily pass has sent it. */
async function asked(placed: Reserved): Promise<string> {
  await notifyOverdue(payload);
  const [email] = await placed.emails("reservation-overdue");
  return new URL(email!.data.waitUrl!).pathname.split("/").at(-1)!;
}

beforeAll(async () => {
  payload = await getPayload({ config });
});

afterAll(async () => {
  const db = payload.db.drizzle;
  const mine = sql`(SELECT id FROM orders WHERE stripe_session_id LIKE ${`cs_test_${tag}%`})`;
  await db.execute(sql`DELETE FROM emails WHERE order_id IN ${mine}`);
  // Left as served, so that no later run asks about them again.
  await db.execute(sql`
    UPDATE orders_lines SET reserved_until = ${expiryTimestamp("2099-01-01")}
    WHERE status = 'reserved' AND _parent_id IN ${mine}`);
  await payload.db.destroy?.();
});

beforeEach(() => alerts.reportAlert.mockClear());

describe("F-061 CA-1, CA-2: the daily pass", () => {
  it("asks each customer once per line and date, also with two runs at once (CA-6)", async () => {
    const soap = await variant();
    const placed = await reserved([{ variant: soap, unit: 800, quantity: 2 }]);
    const dueToday = await reserved([{ variant: soap, unit: 800 }], { until: today });
    const runs = await Promise.all([notifyOverdue(payload), notifyOverdue(payload)]);
    const told = runs.flat().filter((line) => line.number === placed.number);
    expect(told).toEqual([
      { number: placed.number, product: `Line ${soap}`, units: 2, until: LATE },
    ]);
    expect(await notifyOverdue(payload)).toEqual([]);

    const [email, ...more] = await placed.emails("reservation-overdue");
    expect(more).toEqual([]);
    expect(email).toMatchObject({ to: placed.email, data: { number: placed.number, until: LATE } });
    expect(email!.data.waitUrl).toMatch(/\/de\/reservierung\/[\w-]{43}\?choice=wait$/);
    // CA-1: the last day itself is still at risk, not overdue.
    expect(await dueToday.emails("reservation-overdue")).toEqual([]);
    const numbers = (await linesAtRisk(payload, today, 0)).map((line) => line.number);
    expect(numbers).toContain(dueToday.number);
    expect(numbers).not.toContain(placed.number);
  });

  it("writes nothing to an order that got its stock", async () => {
    const soap = await variant();
    const placed = await reserved([{ variant: soap, unit: 800 }]);
    await lot(soap, 1);
    await notifyOverdue(payload);
    expect(await placed.statuses()).toEqual(["allocated"]);
    expect(await placed.emails("reservation-overdue")).toEqual([]);
  });
});

describe("F-061: a customer who deleted the account (F-034 CA-8)", () => {
  it("gets no email, and the old link is nothing", async () => {
    const placed = await reserved([{ variant: await variant(), unit: 800 }]);
    const token = await asked(placed);
    const silent = await reserved([{ variant: await variant(), unit: 800 }]);
    for (const { email } of [placed, silent]) {
      await deleteAccount(payload, { id: `none-${tag}`, email, name: "", locale: "de" });
    }
    expect(await readChoice(payload, token, null)).toBeNull();
    await notifyOverdue(payload);
    expect(await silent.emails("reservation-overdue")).toEqual([]);
  });
});

describe("F-061 CA-3, CA-5: the link", () => {
  it("waiting keeps the place and the link chooses once; the account can still cancel", async () => {
    const soap = await variant();
    const placed = await reserved([{ variant: soap, unit: 800 }]);
    const token = await asked(placed);
    // Opening it changes nothing.
    expect(await readChoice(payload, token, null)).toEqual({
      view: "open",
      number: placed.number,
      product: `Line ${soap}`,
      units: 1,
      until: LATE,
      newDate: null,
      owner: false,
    });
    expect(await placed.choose(token, "wait")).toBe("done");
    expect(await placed.statuses()).toEqual(["reserved"]);
    expect(await placed.choose(token, "wait")).toBe("closed");
    expect(await placed.choose(token, "cancel")).toBe("closed");
    expect(await placed.choose(token, "cancel", "other@example.com")).toBe("closed");
    expect(placed.refunds).toEqual([]);
    expect((await reservationQueue(payload, soap, 7))!.queue).toMatchObject([
      { choice: "wait", due: "overdue" },
    ]);
    const mine = await ordersByEmail(payload, placed.email);
    expect(mine[0]!.lines[0]!.reservation).toMatchObject({ late: "waiting" });

    expect((await readChoice(payload, token, placed.email.toUpperCase()))!.owner).toBe(true);
    expect(await placed.choose(token, "cancel", placed.email)).toBe("done");
    expect(await readChoice(payload, token, null)).toMatchObject({ view: "cancelled", units: 1 });
    expect(await placed.order()).toEqual({ status: "refunded", refunded: 1590 });
  });

  it("an unknown or malformed link is nothing", async () => {
    for (const token of ["x", "t".repeat(43)]) {
      expect(await readChoice(payload, token, null)).toBeNull();
      expect(await chooseReservation(payload, token, "wait")).toBe("closed");
    }
  });

  it("D-8: the account gets the link of its own overdue lines, before or after the email", async () => {
    const soap = await variant();
    const placed = await reserved([{ variant: soap, unit: 800 }]);
    const ahead = await reserved([{ variant: soap, unit: 800 }], { until: today });
    const line = placed.lines[0]!.id;
    const token = await choiceOfLine(payload, placed.email, line);
    expect(await readChoice(payload, token!, placed.email)).toMatchObject({
      view: "open",
      owner: true,
    });
    expect(await choiceOfLine(payload, "other@example.com", line)).toBeNull();
    expect(await choiceOfLine(payload, ahead.email, ahead.lines[0]!.id)).toBeNull();
    // The same link later, in the email.
    expect(await asked(placed)).toBe(token);
    expect(await choiceOfLine(payload, placed.email, line)).toBe(token);
  });
});

describe("F-061 CA-4: cancelling", () => {
  it("refunds one line of two; the last one takes the packaging and the shipping (decision 1)", async () => {
    const [soap, cream, box] = [await variant(), await variant(), await variant(1)];
    const placed = await reserved([
      { variant: soap, unit: 800, quantity: 2 },
      { variant: cream, unit: 500 },
      { variant: box, unit: 300, packaging: true },
    ]);
    const email = placed.email;
    const tokens = [
      (await choiceOfLine(payload, email, placed.lines[0]!.id))!,
      (await choiceOfLine(payload, email, placed.lines[1]!.id))!,
    ];
    expect(await placed.choose(tokens[0]!, "cancel")).toBe("done");
    expect(await placed.order()).toEqual({ status: "reserved", refunded: 1600 });
    expect(await placed.choose(tokens[1]!, "cancel")).toBe("done");
    expect(await placed.order()).toEqual({ status: "refunded", refunded: 1600 + 500 + 300 + 790 });
    expect(await placed.statuses()).toEqual(["refunded", "refunded", "refunded"]);
    expect(placed.refunds.map((refund) => refund.amount)).toEqual([1600, 1590]);
    expect(await placed.emails("refund")).toHaveLength(2);
    // The box is back on its shelf, with its movement.
    const { rows } = await payload.db.drizzle.execute<{ quantity: string }>(
      sql`SELECT quantity_available AS quantity FROM lots WHERE variant_id = ${box}`,
    );
    expect(rows.map((row) => Number(row.quantity))).toEqual([1]);
  });

  it("CA-6: two clicks at once give the money back once", async () => {
    const placed = await reserved([{ variant: await variant(), unit: 800 }]);
    const token = await asked(placed);
    const results = await Promise.all([
      placed.choose(token, "cancel"),
      placed.choose(token, "cancel"),
    ]);
    expect(results.sort()).toEqual(["closed", "done"]);
    expect(placed.refunds.map((refund) => refund.amount)).toEqual([1590]);
  });

  it("D-6: a lot and a cancellation at once: one of them wins, never both", async () => {
    const soap = await variant();
    const placed = await reserved([{ variant: soap, unit: 800 }]);
    const token = await asked(placed);
    const [choice] = await Promise.all([placed.choose(token, "cancel"), lot(soap, 1)]);
    const [status] = await placed.statuses();
    const view = (await readChoice(payload, token, null))!.view;
    if (choice === "done") {
      expect([status, view, placed.refunds.length]).toEqual(["refunded", "cancelled", 1]);
    } else {
      expect([choice, status, view, placed.refunds.length]).toEqual([
        "closed",
        "allocated",
        "served",
        0,
      ]);
    }
  });

  it("what was paid with store credit goes back as store credit, without Stripe", async () => {
    const placed = await reserved([{ variant: await variant(), unit: 800 }], { credit: 1590 });
    expect(await creditBalance(payload, placed.email)).toBe(0);
    expect(await placed.choose(await asked(placed), "cancel")).toBe("done");
    expect(await creditBalance(payload, placed.email)).toBe(1590);
    expect(placed.keys).toEqual([]);
  });

  it("D-5: a refusal by Stripe saves nothing, alerts, and the same link works later", async () => {
    const placed = await reserved([{ variant: await variant(), unit: 800 }], { refuse: true });
    const token = await asked(placed);
    expect(await placed.choose(token, "cancel")).toBe("failed");
    expect(alerts.reportAlert).toHaveBeenCalledWith(
      "reservation-cancel",
      expect.any(String),
      expect.anything(),
    );
    expect(await placed.order()).toEqual({ status: "reserved", refunded: 0 });
    expect((await readChoice(payload, token, null))!.view).toBe("open");
    placed.state.refuse = false;
    expect(await placed.choose(token, "cancel")).toBe("done");
    // The same idempotency key: had Stripe refunded before failing, it would not do it twice.
    expect(new Set(placed.keys).size).toBe(1);
  });

  it("the money goes back even when the packaging cannot go back to its lot", async () => {
    const [soap, box] = [await variant(), await variant(1)];
    const placed = await reserved([
      { variant: soap, unit: 800 },
      { variant: box, unit: 300, packaging: true },
    ]);
    await payload.db.drizzle.execute(
      sql`UPDATE lots SET expires_at = ${expiryTimestamp(LATE)} WHERE variant_id = ${box}`,
    );
    expect(await placed.choose(await asked(placed), "cancel")).toBe("done");
    expect(await placed.order()).toEqual({ status: "refunded", refunded: 1890 });
  });
});

describe("F-061 CA-5, D-7: the shop's new date", () => {
  it("moves only the overdue lines, tells who waits, and starts again when it passes", async () => {
    const soap = await variant();
    const waits = await reserved([{ variant: soap, unit: 800 }]);
    const silent = await reserved([{ variant: soap, unit: 800 }]);
    const ahead = await reserved([{ variant: soap, unit: 800 }], { until: addDays(today, 40) });
    const token = await asked(waits);
    await waits.choose(token, "wait");

    const next = addDays(today, 10);
    for (const bad of [LATE, "", null]) {
      await expect(setNewDate(payload, admin, soap, bad)).rejects.toMatchObject({ status: 400 });
    }
    expect(await setNewDate(payload, admin, soap, next)).toEqual({ lines: 2, emails: 1 });
    expect([await waits.until(), await silent.until(), await ahead.until()]).toEqual([
      next,
      next,
      addDays(today, 40),
    ]);
    expect(await waits.emails("reservation-new-date")).toMatchObject([{ data: { until: next } }]);
    expect(await silent.emails("reservation-new-date")).toEqual([]);
    expect(await readChoice(payload, token, waits.email)).toMatchObject({
      view: "newDate",
      newDate: next,
    });
    expect(await waits.choose(token, "cancel", waits.email)).toBe("closed");
    const { rows: notes } = await payload.db.drizzle.execute<{ text: string; author: string }>(
      sql`SELECT text, author FROM orders_notes WHERE _parent_id = ${waits.orderId}`,
    );
    expect(notes).toMatchObject([{ author: admin.email }]);
    expect(notes[0]!.text).toContain(next);
    // Nothing overdue any more.
    await expect(setNewDate(payload, admin, soap, next)).rejects.toMatchObject({ status: 409 });

    // CA-5: past the new date, the same question again, with its own link.
    await notifyOverdue(payload, addDays(next, 1));
    const emails = await waits.emails("reservation-overdue");
    expect(emails).toHaveLength(2);
    expect(emails[1]!.data.until).toBe(next);
    expect(emails[1]!.data.waitUrl).not.toContain(token);
  });
});
