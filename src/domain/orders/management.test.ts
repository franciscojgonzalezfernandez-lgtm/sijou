import { describe, expect, it } from "vitest";

import {
  CSV_HEADERS,
  NOTE_MAX,
  ORDER_STATUS_VALUES,
  canTransition,
  csvCell,
  csvMoney,
  isOrderStatus,
  manualTransitions,
  ordersCsv,
  parseNote,
  parseShipment,
  planShipment,
  statusAfterDelivery,
  type CsvOrder,
  type ManagedLine,
  type OrderState,
  type OrderStatus,
} from "./management";

const line = (
  id: string,
  status: ManagedLine["status"] = "allocated",
  kind: ManagedLine["kind"] = "product",
): ManagedLine => ({ id, status, kind });

const order = (over: Partial<OrderState> = {}): OrderState => ({
  status: "paid",
  lines: [line("a"), line("b")],
  shipments: [],
  ...over,
});

describe("CA-2: the state machine", () => {
  const allowed: Record<OrderStatus, OrderStatus[]> = {
    reserved: ["paid", "preparing", "cancelled", "refunded"],
    paid: ["preparing", "shipped", "cancelled", "refunded", "exchange"],
    preparing: ["paid", "shipped", "cancelled", "refunded", "exchange"],
    shipped: ["delivered", "refunded", "exchange"],
    delivered: ["refunded", "exchange"],
    exchange: ["shipped", "delivered", "refunded"],
    cancelled: [],
    refunded: [],
  };

  it("allows exactly the documented transitions", () => {
    for (const from of ORDER_STATUS_VALUES) {
      for (const to of ORDER_STATUS_VALUES) {
        expect(canTransition(from, to), `${from} → ${to}`).toBe(allowed[from].includes(to));
      }
    }
  });

  it("knows its states", () => {
    expect(ORDER_STATUS_VALUES).toHaveLength(8);
    expect(isOrderStatus("preparing")).toBe(true);
    expect(isOrderStatus("lost")).toBe(false);
    expect(isOrderStatus(3)).toBe(false);
  });

  it("offers the admin only the manual ones", () => {
    expect(manualTransitions(order())).toEqual(["preparing"]);
    expect(manualTransitions(order({ status: "preparing" }))).toEqual(["paid"]);
    expect(manualTransitions(order({ status: "shipped" }))).toEqual(["delivered"]);
    for (const status of ["reserved", "delivered", "cancelled", "refunded", "exchange"] as const) {
      expect(manualTransitions(order({ status }))).toEqual([]);
    }
  });

  it("D-4: no way back to «Pagado» once a parcel has left", () => {
    const partly = order({ status: "preparing", shipments: [{ id: "s1", deliveredAt: null }] });
    expect(manualTransitions(partly)).toEqual([]);
  });
});

describe("CA-4: reading a shipment", () => {
  it("accepts a carrier alone and trims everything", () => {
    expect(parseShipment({ carrier: "  Die Post ", lineIds: ["a"] })).toEqual({
      ok: true,
      shipment: {
        carrier: "Die Post",
        trackingNumber: null,
        trackingUrl: null,
        paidByShop: false,
        lineIds: ["a"],
      },
    });
  });

  it("keeps the tracking and who pays", () => {
    const parsed = parseShipment({
      carrier: "DHL",
      trackingNumber: " 99.00 ",
      trackingUrl: "https://example.test/t/99",
      paidByShop: true,
      lineIds: ["a", "b"],
    });
    expect(parsed).toMatchObject({
      ok: true,
      shipment: {
        trackingNumber: "99.00",
        trackingUrl: "https://example.test/t/99",
        paidByShop: true,
      },
    });
  });

  it("says everything that is wrong at once", () => {
    const parsed = parseShipment({
      carrier: "",
      trackingNumber: "x".repeat(121),
      trackingUrl: "javascript:alert(1)",
      lineIds: "a",
    });
    expect(parsed.ok).toBe(false);
    expect(!parsed.ok && parsed.errors.map((error) => error.path)).toEqual([
      "carrier",
      "trackingNumber",
      "trackingUrl",
      "lineIds",
    ]);
  });

  it("refuses long carriers, broken or endless links and repeated lines", () => {
    const paths = (input: Record<string, unknown>) => {
      const parsed = parseShipment(input);
      return parsed.ok ? [] : parsed.errors.map((error) => error.path);
    };
    expect(paths({ carrier: "x".repeat(81), lineIds: ["a"] })).toEqual(["carrier"]);
    expect(paths({ carrier: "DHL", trackingUrl: "not a link", lineIds: ["a"] })).toEqual([
      "trackingUrl",
    ]);
    expect(
      paths({ carrier: "DHL", trackingUrl: `https://e.test/${"x".repeat(500)}`, lineIds: ["a"] }),
    ).toEqual(["trackingUrl"]);
    expect(paths({ carrier: "DHL", lineIds: ["a", "a"] })).toEqual(["lineIds"]);
    expect(paths({ carrier: "DHL", lineIds: [3, ""] })).toEqual(["lineIds"]);
    expect(paths({ carrier: 7, trackingUrl: "http://e.test/1", lineIds: ["a"] })).toEqual([
      "carrier",
    ]);
  });
});

describe("CA-4: what a shipment does", () => {
  it("a parcel with every product line ships the order", () => {
    expect(planShipment(order(), ["a", "b"])).toEqual({
      ok: true,
      lineIds: ["a", "b"],
      status: "shipped",
    });
  });

  it("a partial parcel leaves it in preparation, and the packaging goes with the first one", () => {
    const withBox = order({ lines: [line("a"), line("b"), line("box", "allocated", "packaging")] });
    expect(planShipment(withBox, ["a"])).toEqual({
      ok: true,
      lineIds: ["a", "box"],
      status: "preparing",
    });
    const second = order({
      status: "preparing",
      lines: [line("a", "shipped"), line("b"), line("box", "shipped", "packaging")],
      shipments: [{ id: "s1", deliveredAt: null }],
    });
    expect(planShipment(second, ["b"])).toEqual({ ok: true, lineIds: ["b"], status: "shipped" });
  });

  it("refunded lines do not hold the order back", () => {
    const shortage = order({ lines: [line("a"), line("b", "refunded")] });
    expect(planShipment(shortage, ["a"])).toMatchObject({ ok: true, status: "shipped" });
  });

  it("an exchange keeps its state until the replacement has fully left", () => {
    const exchange = order({ status: "exchange" });
    expect(planShipment(exchange, ["a"])).toMatchObject({ ok: true, status: "exchange" });
    expect(planShipment(exchange, ["a", "b"])).toMatchObject({ ok: true, status: "shipped" });
  });

  it("refuses lines that cannot travel", () => {
    const message = (state: OrderState, ids: string[]) => {
      const plan = planShipment(state, ids);
      return plan.ok ? null : plan.errors[0]?.message;
    };
    expect(message(order(), [])).toMatch(/al menos una/);
    expect(message(order(), ["zzz"])).toMatch(/no es de este pedido/);
    expect(message(order({ lines: [line("box", "allocated", "packaging")] }), ["box"])).toMatch(
      /no es de este pedido/,
    );
    expect(message(order({ lines: [line("a", "shipped")] }), ["a"])).toMatch(/ya está enviada/);
    expect(message(order({ lines: [line("a", "refunded")] }), ["a"])).toMatch(/reembolsada/);
  });

  it("refuses orders that are not being prepared", () => {
    for (const status of ["reserved", "shipped", "delivered", "cancelled", "refunded"] as const) {
      const plan = planShipment(order({ status }), ["a"]);
      expect(plan.ok, status).toBe(false);
    }
  });
});

describe("CA-5: delivered", () => {
  const shipped = (shipments: OrderState["shipments"]) => order({ status: "shipped", shipments });

  it("the only parcel arriving delivers the order", () => {
    expect(statusAfterDelivery(shipped([{ id: "s1", deliveredAt: null }]), "s1")).toBe("delivered");
  });

  it("waits for every parcel", () => {
    const two = shipped([
      { id: "s1", deliveredAt: null },
      { id: "s2", deliveredAt: null },
    ]);
    expect(statusAfterDelivery(two, "s1")).toBe("shipped");
    const last = shipped([
      { id: "s1", deliveredAt: "2027-01-02T10:00:00.000Z" },
      { id: "s2", deliveredAt: null },
    ]);
    expect(statusAfterDelivery(last, "s2")).toBe("delivered");
  });

  it("a parcel arriving while the rest is still being prepared changes nothing", () => {
    const partly = order({ status: "preparing", shipments: [{ id: "s1", deliveredAt: null }] });
    expect(statusAfterDelivery(partly, "s1")).toBe("preparing");
  });
});

describe("CA-6: notes", () => {
  it("trims and limits", () => {
    expect(parseNote("  Llamar antes  ")).toEqual({ ok: true, text: "Llamar antes" });
    expect(parseNote("   ").ok).toBe(false);
    expect(parseNote(undefined).ok).toBe(false);
    expect(parseNote("x".repeat(NOTE_MAX)).ok).toBe(true);
    expect(parseNote("x".repeat(NOTE_MAX + 1)).ok).toBe(false);
  });
});

describe("CA-7: CSV", () => {
  const sample: CsvOrder = {
    number: "SJ-2027-000001",
    createdAt: "2027-01-15T11:30:00.000Z",
    status: "shipped",
    email: "c@example.test",
    shippingName: 'Ana "la jefa"; S.L.',
    company: null,
    addressLine1: "Bahnhofstrasse 1",
    addressLine2: "2. Stock",
    postalCode: "8001",
    city: "Zürich",
    country: "CH",
    paymentMethod: "twint",
    shipping: 850,
    total: 5830,
    refunded: 0,
    tracking: ["99.00.1", "99.00.2"],
    lines: [
      {
        name: "=HYPERLINK(1)",
        sku: "CR-50",
        kind: "product",
        quantity: 2,
        unitPrice: 2490,
        status: "shipped",
      },
      {
        name: "Caja regalo",
        sku: null,
        kind: "packaging",
        quantity: 1,
        unitPrice: 0,
        status: "allocated",
      },
    ],
  };

  it("starts with the BOM and the headers, one row per line, CRLF between rows", () => {
    const csv = ordersCsv([sample]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const rows = csv.slice(1).split("\r\n");
    expect(rows).toHaveLength(4);
    expect(rows[3]).toBe("");
    expect(rows[0]).toBe(CSV_HEADERS.join(";"));
    expect(rows[1]).toBe(
      [
        "SJ-2027-000001",
        "2027-01-15 12:30",
        "Enviado",
        "c@example.test",
        '"Ana ""la jefa""; S.L."',
        "",
        "Bahnhofstrasse 1, 2. Stock",
        "8001",
        "Zürich",
        "CH",
        "twint",
        "'=HYPERLINK(1)",
        "CR-50",
        "Producto",
        "2",
        "24.90",
        "49.80",
        "Enviada",
        "8.50",
        "58.30",
        "0.00",
        "99.00.1 / 99.00.2",
      ].join(";"),
    );
    expect(rows[2]).toContain(";Caja regalo;;Packaging;1;0.00;0.00;Asignada;");
  });

  it("with no orders there are only headers", () => {
    expect(ordersCsv([])).toBe(`﻿${CSV_HEADERS.join(";")}\r\n`);
  });

  it("defuses formulas and quotes line breaks", () => {
    expect(csvCell("+41 79 000")).toBe("'+41 79 000");
    expect(csvCell("-1")).toBe("'-1");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("\tx")).toBe("'\tx");
    expect(csvCell("dos\nlíneas")).toBe('"dos\nlíneas"');
    expect(csvCell("normal")).toBe("normal");
    expect(csvCell(null)).toBe("");
    expect(csvCell(-3)).toBe("-3");
    expect(csvMoney(5)).toBe("0.05");
  });
});
