import { act, render, screen, waitFor } from "@testing-library/react";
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
import { ENGAGEMENT_EVENT, SHOW_INSTALL_EVENT } from "@/lib/engagement";
import * as pushClient from "@/lib/push/client";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1";

function setUa(ua: string) {
  Object.defineProperty(window.navigator, "userAgent", { value: ua, configurable: true });
}
function setCount(n: number) {
  window.localStorage.setItem("saytwist:translation-count", String(n));
}

describe("PwaPrompts", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
    vi.mocked(pushClient.pushSupported).mockReturnValue(false);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("shows nothing before the visitor has translated twice", async () => {
    setUa(IPHONE);
    setCount(1);
    render(<PwaPrompts />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers the iPhone home-screen steps after two translations, and remembers a dismissal", async () => {
    setUa(IPHONE);
    setCount(2);
    render(<PwaPrompts />);
    expect(await screen.findByText("Add SayTwist to your home screen")).toBeTruthy();
    act(() => screen.getAllByRole("button", { name: "Not now" })[0].click());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    act(() => { window.dispatchEvent(new Event(ENGAGEMENT_EVENT)); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("in in-app browsers only suggests opening the real browser, never install or push", async () => {
    setUa(IPHONE + " Pinterest for iOS");
    setCount(5);
    vi.mocked(pushClient.pushSupported).mockReturnValue(true);
    render(<PwaPrompts />);
    expect(await screen.findByText("Keep SayTwist on your phone")).toBeTruthy();
    expect(screen.queryByText("Add SayTwist to your home screen")).toBeNull();
    expect(screen.getByRole("button", { name: "Open in Safari" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
  });

  it("offers a manual route when the hand-off to Safari is blocked", async () => {
    setUa(IPHONE + " Pinterest for iOS");
    setCount(5);
    render(<PwaPrompts />);
    await screen.findByText("Keep SayTwist on your phone");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      act(() => screen.getByRole("button", { name: "Open in Safari" }).click());
      await act(async () => { vi.advanceTimersByTime(2000); });
    } finally {
      vi.useRealTimers();
    }
    expect(await screen.findByRole("button", { name: "Copy link" })).toBeTruthy();
    expect(screen.getByText(/paste it in Safari/)).toBeTruthy();
  });

  it("shows the install steps right away when arriving from the in-app hand-off", async () => {
    setUa(IPHONE);
    setCount(0);
    window.history.pushState({}, "", "/translators/jester-translator?add=home");
    try {
      render(<PwaPrompts />);
      expect(await screen.findByText("Add SayTwist to your home screen")).toBeTruthy();
      expect(screen.getByText("Add to Home Screen")).toBeTruthy();
    } finally {
      window.history.pushState({}, "", "/");
    }
  });

  it("stays quiet in in-app browsers before two translations", async () => {
    setUa(IPHONE + " Pinterest for iOS");
    setCount(1);
    render(<PwaPrompts />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks in-app visitors again the next day, not after two weeks", async () => {
    setUa(IPHONE + " Pinterest for iOS");
    setCount(3);
    window.localStorage.setItem("saytwist:open-browser-dismissed", String(Date.now() - 2 * 86_400_000));
    render(<PwaPrompts />);
    expect(await screen.findByText("Keep SayTwist on your phone")).toBeTruthy();
  });

  it("opens the prompt on demand from the footer link, ignoring count and dismissals", async () => {
    setUa(IPHONE);
    setCount(0);
    window.localStorage.setItem("saytwist:pwa-install-dismissed", String(Date.now()));
    render(<PwaPrompts />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => { window.dispatchEvent(new Event(SHOW_INSTALL_EVENT)); });
    expect(await screen.findByText("Add SayTwist to your home screen")).toBeTruthy();
    expect(screen.getByText("Add to Home Screen")).toBeTruthy();
  });

  it("opens the in-app hand-off on demand too", async () => {
    setUa(IPHONE + " Pinterest for iOS");
    setCount(0);
    render(<PwaPrompts />);
    act(() => { window.dispatchEvent(new Event(SHOW_INSTALL_EVENT)); });
    expect(await screen.findByRole("button", { name: "Open in Safari" })).toBeTruthy();
  });

  it("asks for notifications on Android Chrome after a first translation", async () => {
    setUa("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36");
    setCount(1);
    vi.mocked(pushClient.pushSupported).mockReturnValue(true);
    vi.stubGlobal("Notification", { permission: "default" });
    render(<PwaPrompts />);
    expect(await screen.findByText("Get one fun twist a day")).toBeTruthy();
  });

  it("does not ask iPhone visitors for notifications until the app is installed", async () => {
    setUa(IPHONE);
    setCount(1);
    vi.mocked(pushClient.pushSupported).mockReturnValue(true);
    vi.stubGlobal("Notification", { permission: "default" });
    render(<PwaPrompts />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
