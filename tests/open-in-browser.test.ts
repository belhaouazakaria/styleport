import { describe, expect, it } from "vitest";

import { buildOpenInBrowserUrl } from "@/lib/open-in-browser";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Pinterest for iOS";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) Pinterest";

describe("buildOpenInBrowserUrl", () => {
  it("hands iPhone visitors to Safari with the add-to-home flag", () => {
    expect(buildOpenInBrowserUrl("https://saytwist.com/translators/jester-translator#x", IPHONE)).toBe(
      "x-safari-https://saytwist.com/translators/jester-translator?add=home",
    );
  });

  it("keeps existing query parameters and the mirror host", () => {
    expect(buildOpenInBrowserUrl("https://translator.whattypeof.com/a?utm_source=pinterest", IPHONE)).toBe(
      "x-safari-https://translator.whattypeof.com/a?utm_source=pinterest&add=home",
    );
  });

  it("hands Android visitors to Chrome with a safe fallback", () => {
    const url = buildOpenInBrowserUrl("https://saytwist.com/a", ANDROID)!;
    expect(url.startsWith("intent://saytwist.com/a?add=home#Intent;scheme=https;package=com.android.chrome;")).toBe(true);
    expect(url).toContain("S.browser_fallback_url=https%3A%2F%2Fsaytwist.com%2Fa%3Fadd%3Dhome");
  });

  it("refuses non-https pages and unknown devices", () => {
    expect(buildOpenInBrowserUrl("http://saytwist.com/a", IPHONE)).toBeNull();
    expect(buildOpenInBrowserUrl("https://saytwist.com/a", "Mozilla/5.0 (X11; Linux)")).toBeNull();
    expect(buildOpenInBrowserUrl("not a url", IPHONE)).toBeNull();
  });
});
