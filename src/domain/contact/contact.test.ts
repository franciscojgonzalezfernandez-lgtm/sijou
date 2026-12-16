import { describe, expect, it } from "vitest";

import { checkContact, type Field, MAX_LENGTH } from "./form";
import {
  clientIp,
  createStamp,
  ipKey,
  LIMIT_PER_HOUR,
  MAX_AGE_SECONDS,
  MIN_SECONDS,
  spamVerdict,
  stampAge,
} from "./spam";

const valid: Record<Field, string> = {
  name: " Ana ",
  email: "ana@example.com",
  order: "",
  subject: "order",
  message: "¿Cuándo llega mi pedido?",
};
const read = (values: Partial<Record<Field, unknown>>) => (field: Field) =>
  ({ ...valid, ...values })[field];

describe("contact form (F-052 CA-2, CA-5)", () => {
  it("accepts a complete message and trims it; the order number is optional", () => {
    expect(checkContact(read({}))).toEqual({
      ok: true,
      value: {
        name: "Ana",
        email: "ana@example.com",
        order: null,
        subject: "order",
        message: "¿Cuándo llega mi pedido?",
      },
    });
    expect(checkContact(read({ order: " SJ-1042 " }))).toMatchObject({
      value: { order: "SJ-1042" },
    });
  });

  it("says what is wrong with each field", () => {
    expect(
      checkContact(read({ name: "  ", email: "ana@", subject: "spam", message: "Hola", order: 7 })),
    ).toEqual({
      ok: false,
      errors: { name: "required", email: "invalid", subject: "invalid", message: "tooShort" },
    });
    expect(checkContact(read({ email: "", subject: "" }))).toEqual({
      ok: false,
      errors: { email: "required", subject: "required" },
    });
    expect(
      checkContact(read({ message: "x".repeat(MAX_LENGTH.message + 1), order: "1".repeat(41) })),
    ).toEqual({ ok: false, errors: { message: "tooLong", order: "tooLong" } });
  });
});

describe("spam checks (F-052 CA-3)", () => {
  const secret = "test-secret";
  const served = new Date("2026-12-15T10:00:00Z");
  const after = (seconds: number) => new Date(served.getTime() + seconds * 1000);

  it("knows how long ago its own stamp was made, and refuses any other", () => {
    const stamp = createStamp(secret, served);
    expect(stampAge(secret, stamp, after(5))).toBe(5);
    expect(stampAge("other", stamp, after(5))).toBeNull();
    expect(stampAge(secret, stamp.replace(/^\d+/, "1"), after(5))).toBeNull();
    expect(stampAge(secret, `abc.${stamp.split(".")[1]}`, after(5))).toBeNull();
    for (const bad of [undefined, "", "123", "123.", 42]) {
      expect(stampAge(secret, bad, after(5))).toBeNull();
    }
  });

  it("D-4: answers a bot as if it worked and stops a person over the limit", () => {
    const ok = { honeypot: "", ageSeconds: MIN_SECONDS + 1, sentLastHour: 0 };
    expect(spamVerdict(ok)).toBe("ok");
    expect(spamVerdict({ ...ok, honeypot: undefined })).toBe("ok");
    expect(spamVerdict({ ...ok, honeypot: "https://spam.test" })).toBe("bot");
    expect(spamVerdict({ ...ok, ageSeconds: null })).toBe("bot");
    expect(spamVerdict({ ...ok, ageSeconds: MIN_SECONDS - 1 })).toBe("bot");
    expect(spamVerdict({ ...ok, ageSeconds: MAX_AGE_SECONDS + 1 })).toBe("bot");
    expect(spamVerdict({ ...ok, sentLastHour: LIMIT_PER_HOUR })).toBe("limited");
  });

  it("D-3: keeps the IP only as a keyed hash, from the first forwarded address", () => {
    expect(clientIp("203.0.113.7, 10.0.0.1", "10.0.0.2")).toBe("203.0.113.7");
    expect(clientIp(null, " 10.0.0.2 ")).toBe("10.0.0.2");
    expect(clientIp("", null)).toBe("unknown");
    expect(ipKey(secret, "203.0.113.7")).toBe(ipKey(secret, "203.0.113.7"));
    expect(ipKey(secret, "203.0.113.7")).not.toContain("203");
    expect(ipKey(secret, "203.0.113.7")).not.toBe(ipKey(secret, "203.0.113.8"));
  });
});
