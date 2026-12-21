import { describe, expect, it } from "vitest";

import {
  ADDRESS_MAX,
  type AddressField,
  addressLines,
  checkAddress,
  isNewDefault,
  nextDefault,
} from "./address";

const valid: Record<AddressField, string> = {
  name: " Ana  Muster ",
  company: "",
  line1: "Bahnhofstrasse 1",
  line2: "",
  postalCode: "8001",
  city: "Zürich",
  country: "ch",
  phone: "",
};
const read = (values: Partial<Record<AddressField, unknown>>) => (field: AddressField) =>
  ({ ...valid, ...values })[field];

describe("saved addresses (F-034 CA-2)", () => {
  it("CA-2: accepts a complete address, trims it and leaves the optional fields empty", () => {
    expect(checkAddress(read({}))).toEqual({
      ok: true,
      value: {
        name: "Ana Muster",
        company: null,
        line1: "Bahnhofstrasse 1",
        line2: null,
        postalCode: "8001",
        city: "Zürich",
        country: "CH",
        phone: null,
      },
    });
    expect(
      checkAddress(read({ company: "Sijou GmbH", line2: "3. Stock", phone: "+41 44 123 45 67" })),
    ).toMatchObject({
      value: { company: "Sijou GmbH", line2: "3. Stock", phone: "+41 44 123 45 67" },
    });
  });

  it("CA-2: says what is wrong with each field", () => {
    expect(
      checkAddress(
        read({ name: " ", line1: 7, postalCode: "", city: "", country: "XX", phone: "call me" }),
      ),
    ).toEqual({
      ok: false,
      errors: {
        name: "required",
        line1: "required",
        postalCode: "required",
        city: "required",
        country: "invalid",
        phone: "invalid",
      },
    });
    expect(checkAddress(read({ country: "" }))).toEqual({
      ok: false,
      errors: { country: "required" },
    });
    expect(
      checkAddress(read({ city: "x".repeat(ADDRESS_MAX.city + 1), country: "Switzerland" })),
    ).toEqual({ ok: false, errors: { city: "tooLong", country: "invalid" } });
  });

  it("CA-2: the first address is the default; later ones only when asked", () => {
    expect(isNewDefault(0, false)).toBe(true);
    expect(isNewDefault(2, false)).toBe(false);
    expect(isNewDefault(2, true)).toBe(true);
  });

  it("CA-2: deleting the default makes the newest remaining address the default", () => {
    const at = (day: number) => new Date(`2026-12-${String(day).padStart(2, "0")}T10:00:00Z`);
    expect(nextDefault([])).toBeNull();
    expect(
      nextDefault([
        { id: 1, isDefault: true, createdAt: at(1) },
        { id: 2, isDefault: false, createdAt: at(2) },
      ]),
    ).toBeNull();
    expect(
      nextDefault([
        { id: 1, isDefault: false, createdAt: at(1) },
        { id: 3, isDefault: false, createdAt: at(3) },
        { id: 2, isDefault: false, createdAt: at(2) },
      ]),
    ).toBe(3);
    expect(
      nextDefault([
        { id: 4, isDefault: false, createdAt: at(1) },
        { id: 5, isDefault: false, createdAt: at(1) },
      ]),
    ).toBe(5);
  });

  it("CA-2: shows an address as the lines of a postal label", () => {
    const check = checkAddress(read({ company: "Sijou GmbH", phone: "044 123 45 67" }));
    if (!check.ok) throw new Error("expected a valid address");
    expect(addressLines(check.value, "Schweiz")).toEqual([
      "Ana Muster",
      "Sijou GmbH",
      "Bahnhofstrasse 1",
      "8001 Zürich",
      "Schweiz",
      "044 123 45 67",
    ]);
  });
});
