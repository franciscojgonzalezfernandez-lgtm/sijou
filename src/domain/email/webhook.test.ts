import { describe, expect, it } from "vitest";

import { WEBHOOK_TOLERANCE_SECONDS, signWebhook, verifyWebhook } from "./webhook";

const secret = `whsec_${Buffer.from("test-secret-bytes").toString("base64")}`;
const now = new Date("2026-12-06T12:00:00Z");
const timestamp = String(now.getTime() / 1000);
const body = JSON.stringify({ type: "email.bounced", data: { email_id: "re_1" } });
const signature = signWebhook("msg_1", timestamp, body, secret);

describe("verifyWebhook", () => {
  it("accepts a valid signature, also among several", () => {
    expect(verifyWebhook({ id: "msg_1", timestamp, signature }, body, secret, now)).toBe(true);
    expect(
      verifyWebhook(
        { id: "msg_1", timestamp, signature: `v1,b3RoZXI= ${signature}` },
        body,
        secret,
        now,
      ),
    ).toBe(true);
  });

  it("refuses a changed body, another secret or a forged signature", () => {
    expect(verifyWebhook({ id: "msg_1", timestamp, signature }, `${body} `, secret, now)).toBe(
      false,
    );
    expect(verifyWebhook({ id: "msg_1", timestamp, signature }, body, "whsec_b3RoZXI=", now)).toBe(
      false,
    );
    expect(verifyWebhook({ id: "msg_1", timestamp, signature: "v1,AAAA" }, body, secret, now)).toBe(
      false,
    );
    expect(
      verifyWebhook(
        { id: "msg_1", timestamp, signature: signature.replace("v1", "v2") },
        body,
        secret,
        now,
      ),
    ).toBe(false);
    expect(verifyWebhook({ id: "msg_1", timestamp, signature: "v1" }, body, secret, now)).toBe(
      false,
    );
  });

  it("refuses missing headers or secret, bad timestamps and old events", () => {
    expect(verifyWebhook({ id: null, timestamp, signature }, body, secret, now)).toBe(false);
    expect(verifyWebhook({ id: "msg_1", timestamp: null, signature }, body, secret, now)).toBe(
      false,
    );
    expect(verifyWebhook({ id: "msg_1", timestamp, signature: null }, body, secret, now)).toBe(
      false,
    );
    expect(verifyWebhook({ id: "msg_1", timestamp, signature }, body, "", now)).toBe(false);
    expect(verifyWebhook({ id: "msg_1", timestamp: "soon", signature }, body, secret, now)).toBe(
      false,
    );
    const later = new Date(now.getTime() + (WEBHOOK_TOLERANCE_SECONDS + 1) * 1000);
    expect(verifyWebhook({ id: "msg_1", timestamp, signature }, body, secret, later)).toBe(false);
  });
});
