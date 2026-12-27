import { beforeEach, describe, expect, it, vi } from "vitest";

const revalidateTag = vi.fn();
const after = vi.fn();
vi.mock("next/cache", () => ({ revalidateTag }));
vi.mock("next/server", () => ({ after }));

const { expireTag, SETTLE_MS } = await import("./expire-tag");

describe("expireTag", () => {
  beforeEach(() => {
    revalidateTag.mockReset();
    after.mockReset();
  });

  it("expires the tag now and again once the visits under way are over", async () => {
    vi.useFakeTimers();
    try {
      expireTag("catalog");
      expect(revalidateTag).toHaveBeenCalledWith("catalog", { expire: 0 });
      expect(after).toHaveBeenCalledOnce();
      revalidateTag.mockClear();
      const done = (after.mock.calls[0]![0] as () => Promise<void>)();
      await vi.advanceTimersByTimeAsync(SETTLE_MS - 1);
      expect(revalidateTag).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await done;
      expect(revalidateTag).toHaveBeenCalledWith("catalog", { expire: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("does nothing outside Next.js", () => {
    revalidateTag.mockImplementation(() => {
      throw new Error("no store");
    });
    expect(() => expireTag("catalog")).not.toThrow();
    expect(after).not.toHaveBeenCalled();
  });

  it("keeps the first expiry when there is no request to run after", () => {
    after.mockImplementation(() => {
      throw new Error("outside a request");
    });
    expect(() => expireTag("catalog")).not.toThrow();
    expect(revalidateTag).toHaveBeenCalledOnce();
  });
});
