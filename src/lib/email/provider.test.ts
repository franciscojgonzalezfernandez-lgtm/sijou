import { describe, expect, it, vi } from "vitest";

import { captureProvider, resendProvider, type OutgoingEmail } from "./provider";

const email: OutgoingEmail = {
  id: 42,
  from: "Sijôu <hola@example.com>",
  replyTo: "help@example.com",
  to: "jane.doe@example.com",
  subject: "Hello",
  html: "<p>Hi</p>",
  text: "Hi",
};

function fetchReturning(response: Response) {
  return vi.fn<typeof fetch>().mockResolvedValue(response);
}

describe("captureProvider", () => {
  it("never sends and reports a capture", async () => {
    await expect(captureProvider.send(email)).resolves.toEqual({
      ok: true,
      providerId: null,
      captured: true,
    });
  });
});

describe("resendProvider", () => {
  it("posts the email with the row's idempotency key and returns Resend's id", async () => {
    const fetchImpl = fetchReturning(Response.json({ id: "re_123" }));
    const result = await resendProvider("re_key", fetchImpl).send(email);
    expect(result).toEqual({ ok: true, providerId: "re_123", captured: false });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    const headers = init!.headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toBe("sijou-email-42");
    expect(headers.Authorization).toBe("Bearer re_key");
    expect(JSON.parse(init!.body as string)).toMatchObject({
      to: ["jane.doe@example.com"],
      reply_to: "help@example.com",
      text: "Hi",
    });
  });

  it("omits reply_to without one and tolerates a body without id", async () => {
    const fetchImpl = fetchReturning(new Response("not json", { status: 200 }));
    const result = await resendProvider("k", fetchImpl).send({ ...email, replyTo: null });
    expect(result).toEqual({ ok: true, providerId: null, captured: false });
    expect(JSON.parse(fetchImpl.mock.calls[0]![1]!.body as string)).not.toHaveProperty("reply_to");
  });

  it("returns the HTTP status and a scrubbed error on failure", async () => {
    const fetchImpl = fetchReturning(
      new Response("invalid to: jane.doe@example.com", { status: 422 }),
    );
    const result = await resendProvider("k", fetchImpl).send(email);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(422);
    expect(result.error).not.toContain("jane.doe@example.com");
  });

  it("reports network errors without a status (retryable)", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error("ECONNRESET"));
    const result = await resendProvider("k", fetchImpl).send(email);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("ECONNRESET");
    expect(result.status).toBeUndefined();
  });
});
