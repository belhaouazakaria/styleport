import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/translators/jester-translator" }));
vi.mock("@/lib/push/client", () => ({
  pushSupported: vi.fn(() => false),
  registerServiceWorker: vi.fn(async () => null),
  refreshSubscription: vi.fn(async () => undefined),
  getExistingSubscription: vi.fn(async () => null),
  subscribeToPush: vi.fn(async () => "granted"),
}));

import { PwaPrompts } from "@/components/pwa/pwa-prompts";
import * as pushClient from "@/lib/push/client";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36";

function setUa(ua: string) {
  Object.defineProperty(window.navigator, "userAgent", { value: ua, configurable: true });
}
function setCount(n: number) {
  window.localStorage.setItem("saytwist:translation-count", String(n));
}

describe("PwaPrompts (notifications only; installing lives in the install card)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
    vi.mocked(pushClient.pushSupported).mockReturnValue(true);
    vi.stubGlobal("Notification", { permission: "default" });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("asks for notifications on Android Chrome after a first translation", async () => {
    setUa(ANDROID);
    setCount(1);
    render(<PwaPrompts />);
    expect(await screen.findByText("Get one fun twist a day")).toBeTruthy();
  });

  it("waits for a first translation", async () => {
    setUa(ANDROID);
    setCount(0);
    render(<PwaPrompts />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not ask iPhone visitors until the app is installed", async () => {
    setUa(IPHONE);
    setCount(3);
    render(<PwaPrompts />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("never asks inside in-app browsers and remembers a dismissal", async () => {
    setUa(ANDROID + " Pinterest");
    setCount(3);
    const first = render(<PwaPrompts />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByRole("dialog")).toBeNull();
    first.unmount();

    setUa(ANDROID);
    const second = render(<PwaPrompts />);
    expect(await screen.findByText("Get one fun twist a day")).toBeTruthy();
    act(() => screen.getAllByRole("button", { name: "Not now" })[0].click());
    second.unmount();
    render(<PwaPrompts />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
