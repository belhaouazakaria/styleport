import { afterEach, describe, expect, it, vi } from "vitest";

import { shareLink } from "@/lib/share";

const data = { title: "t", text: "x", url: "https://saytwist.com/a" };

describe("shareLink", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses the native share sheet when available", async () => {
    const share = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...window.navigator, share });
    expect(await shareLink(data)).toBe("shared");
    expect(share).toHaveBeenCalledWith(data);
  });

  it("treats a dismissed sheet as cancelled", async () => {
    vi.stubGlobal("navigator", { ...window.navigator, share: vi.fn(async () => { throw new DOMException("x", "AbortError"); }) });
    expect(await shareLink(data)).toBe("cancelled");
  });

  it("copies the link when the sheet is unavailable or fails", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...window.navigator, share: undefined, clipboard: { writeText } });
    expect(await shareLink(data)).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(data.url);

    vi.stubGlobal("navigator", { ...window.navigator, share: vi.fn(async () => { throw new TypeError("nope"); }), clipboard: { writeText } });
    expect(await shareLink(data)).toBe("copied");
  });
});
