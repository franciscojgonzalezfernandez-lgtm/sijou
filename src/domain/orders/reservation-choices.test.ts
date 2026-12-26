import { describe, expect, it } from "vitest";

import { routing } from "@/i18n/routing";

import type { LifecycleOrder } from "./lifecycle-emails";
import {
  type CancelLine,
  cancelRefund,
  type ChoiceState,
  choiceView,
  isChoice,
  mayChoose,
  newDateEmail,
  newDateError,
  overdueEmail,
  RESERVATION_SEGMENT,
  reservationUrl,
} from "./reservation-choices";

const TOKEN = "t".repeat(43);
const order: LifecycleOrder = {
  id: 7,
  number: "SJ-2027-000007",
  locale: "de",
  email: "ana@example.com",
  shippingName: "Ana",
  accessToken: TOKEN,
};
const line = { id: "l1", name: "Seife", units: 2, until: "2027-04-01" };

describe("F-061 CA-3: the link", () => {
  it("is the page's own address in each language, with an option marked or none", () => {
    expect(reservationUrl("https://sijou.ch/", "de", TOKEN, "cancel")).toBe(
      `https://sijou.ch/de/reservierung/${TOKEN}?choice=cancel`,
    );
    expect(reservationUrl("", "es", TOKEN)).toBe(`/es/reserva/${TOKEN}`);
    const routed = routing.pathnames["/reservation/[token]"];
    for (const locale of ["es", "en", "de"] as const) {
      expect(routed[locale]).toBe(`/${RESERVATION_SEGMENT[locale]}/[token]`);
    }
  });

  it("only «wait» and «cancel» are choices", () => {
    expect(isChoice("wait")).toBe(true);
    expect(isChoice("cancel")).toBe(true);
    expect(isChoice("refund")).toBe(false);
    expect(isChoice(undefined)).toBe(false);
  });

  const state = (over: Partial<ChoiceState> = {}): ChoiceState => ({
    choice: null,
    lineStatus: "reserved",
    until: "2027-04-01",
    lineUntil: "2027-04-01",
    ...over,
  });

  it("shows how the reservation is now, whatever was chosen before", () => {
    expect(choiceView(state())).toBe("open");
    expect(choiceView(state({ choice: "wait" }))).toBe("waiting");
    expect(choiceView(state({ choice: "wait", lineUntil: "2027-05-01" }))).toBe("newDate");
    expect(choiceView(state({ lineUntil: null }))).toBe("newDate");
    expect(choiceView(state({ choice: "wait", lineStatus: "allocated" }))).toBe("served");
    expect(choiceView(state({ lineStatus: "shipped" }))).toBe("served");
    expect(choiceView(state({ choice: "cancel", lineStatus: "refunded" }))).toBe("cancelled");
    // The shop refunded it from the panel.
    expect(choiceView(state({ lineStatus: "refunded" }))).toBe("cancelled");
  });

  it("chooses once; who waits can still cancel, only as the order's customer (D-7)", () => {
    expect(mayChoose("open", "wait", false)).toBe(true);
    expect(mayChoose("open", "cancel", false)).toBe(true);
    expect(mayChoose("waiting", "cancel", true)).toBe(true);
    expect(mayChoose("waiting", "cancel", false)).toBe(false);
    expect(mayChoose("waiting", "wait", true)).toBe(false);
    for (const view of ["cancelled", "served", "newDate"] as const) {
      expect(mayChoose(view, "cancel", true)).toBe(false);
    }
  });
});

describe("F-061 CA-4, decision 1: what cancelling gives back", () => {
  const own: CancelLine = {
    id: "own",
    kind: "product",
    status: "reserved",
    quantity: 3,
    refundedQuantity: 1,
  };
  const box: CancelLine = {
    id: "box",
    kind: "packaging",
    status: "allocated",
    quantity: 1,
    refundedQuantity: 0,
  };

  it("only the line, while another product is still to be sent", () => {
    for (const status of ["reserved", "allocated", "shipped"] as const) {
      expect(cancelRefund([own, { ...own, id: "other", status }, box], "own", true)).toEqual({
        lines: [{ lineId: "own", quantity: 2, restock: false }],
        shipping: false,
      });
    }
  });

  it("the packaging and the shipping too when nothing else is left", () => {
    const refunded: CancelLine = { ...own, id: "gone", status: "refunded" };
    expect(cancelRefund([refunded, own, box], "own", true)).toEqual({
      lines: [
        { lineId: "own", quantity: 2, restock: false },
        { lineId: "box", quantity: 1, restock: true },
      ],
      shipping: true,
    });
    // What was already given back is not given back again.
    expect(cancelRefund([own, { ...box, status: "refunded" }], "own", false)).toEqual({
      lines: [{ lineId: "own", quantity: 2, restock: false }],
      shipping: false,
    });
  });
});

describe("F-061 CA-5: the new date", () => {
  it("is a real day, today or later", () => {
    expect(newDateError("2027-04-02", "2027-04-02")).toBeNull();
    expect(newDateError("2027-04-01", "2027-04-02")).toBe(
      "La nueva fecha no puede haber pasado ya.",
    );
    for (const value of ["", "2027-02-30", undefined, 5]) {
      expect(newDateError(value, "2027-04-02")).toBe("Elige una fecha.");
    }
  });
});

describe("F-061 D-3: the emails, once per line and date", () => {
  it("asks with two links to the same page", () => {
    expect(overdueEmail(order, line, TOKEN, "https://sijou.ch")).toEqual({
      key: "reservation-overdue:l1:2027-04-01",
      template: "reservation-overdue",
      locale: "de",
      to: "ana@example.com",
      orderId: 7,
      data: {
        number: "SJ-2027-000007",
        name: "Seife",
        units: 2,
        until: "2027-04-01",
        waitUrl: `https://sijou.ch/de/reservierung/${TOKEN}?choice=wait`,
        cancelUrl: `https://sijou.ch/de/reservierung/${TOKEN}?choice=cancel`,
      },
    });
  });

  it("answers with the new date", () => {
    expect(newDateEmail(order, line, "https://sijou.ch/x")).toMatchObject({
      key: "reservation-new-date:l1:2027-04-01",
      template: "reservation-new-date",
      data: { until: "2027-04-01", myOrdersUrl: "https://sijou.ch/x" },
    });
  });
});
