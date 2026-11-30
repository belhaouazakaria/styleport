import { afterEach, describe, expect, it, vi } from "vitest";

import { copyText } from "@/lib/copy-text";
import { openExternal } from "@/lib/open-external";

const PINTEREST_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Pinterest for iOS";
const SAFARI_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1";

function setUa(ua: string) {
  Object.defineProperty(window.navigator, "userAgent", { value: ua, configurable: true });
}

describe("openExternal", () => {
  afterEach(() => vi.restoreAllMocks());

  it("navigates in the same tab inside in-app browsers", () => {
    setUa(PINTEREST_UA);
    const open = vi.spyOn(window, "open");
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    openExternal("https://www.pinterest.com/pin/create/button/");
    expect(open).not.toHaveBeenCalled();
    expect(assign).toHaveBeenCalledWith("https://www.pinterest.com/pin/create/button/");
    vi.unstubAllGlobals();
  });

  it("opens a new tab in normal browsers and falls back when it is blocked", () => {
    setUa(SAFARI_UA);
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const open = vi.spyOn(window, "open").mockReturnValueOnce({} as Window);
    openExternal("https://example.com/a");
    expect(open).toHaveBeenCalledWith("https://example.com/a", "_blank");
    expect(assign).not.toHaveBeenCalled();
    open.mockReturnValueOnce(null);
    openExternal("https://example.com/b");
    expect(assign).toHaveBeenCalledWith("https://example.com/b");
    vi.unstubAllGlobals();
  });
});

describe("copyText", () => {
  it("uses the legacy copy path when the Clipboard API is missing", async () => {
    vi.stubGlobal("navigator", { ...window.navigator, clipboard: undefined });
    const exec = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { value: exec, configurable: true });
    expect(await copyText("hello")).toBe(true);
    expect(exec).toHaveBeenCalledWith("copy");
    vi.unstubAllGlobals();
  });
});
