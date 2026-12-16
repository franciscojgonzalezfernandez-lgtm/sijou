import { beforeEach, describe, expect, it, vi } from "vitest";

const revalidateTag = vi.fn();
const after = vi.fn();
vi.mock("next/cache", () => ({ revalidateTag }));
vi.mock("next/server", () => ({ after }));

const { expireTag } = await import("./expire-tag");

describe("expireTag", () => {
  beforeEach(() => {
    revalidateTag.mockReset();
    after.mockReset();
  });

  it("expires the tag now and again once the write is committed", () => {
    expireTag("catalog");
    expect(revalidateTag).toHaveBeenCalledWith("catalog", { expire: 0 });
    expect(after).toHaveBeenCalledOnce();
    revalidateTag.mockClear();
    (after.mock.calls[0]![0] as () => void)();
    expect(revalidateTag).toHaveBeenCalledWith("catalog", { expire: 0 });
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
