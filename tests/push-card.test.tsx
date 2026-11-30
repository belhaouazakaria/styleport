import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/push/client", () => ({
  pushSupported: vi.fn(() => true),
  getExistingSubscription: vi.fn(async () => null),
  subscribeToPush: vi.fn(async () => "granted"),
  unsubscribeFromPush: vi.fn(async () => true),
}));

import { PushCard } from "@/components/pwa/push-card";
import * as pushClient from "@/lib/push/client";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36";

function setUa(ua: string) {
  Object.defineProperty(window.navigator, "userAgent", { value: ua, configurable: true });
}
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });

describe("PushCard", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal("Notification", { permission: "default" });
    vi.mocked(pushClient.pushSupported).mockReturnValue(true);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("shows a one-tap opt-in on Android without any pop-up", async () => {
    setUa(ANDROID);
    render(<PushCard />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /Turn on daily twist/ }));
    await flush();
    expect(pushClient.subscribeToPush).toHaveBeenCalledOnce();
    expect(screen.getByText("Daily twist is on")).toBeTruthy();
  });

  it("tells iPhone Safari visitors to add the app first", async () => {
    setUa(IPHONE);
    render(<PushCard />);
    await flush();
    expect(screen.getByText(/work from the home-screen app/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Turn on daily twist/ })).toBeNull();
  });

  it("offers the button to an installed iPhone app", async () => {
    setUa(IPHONE);
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("standalone"), media: query, addEventListener() {}, removeEventListener() {} }));
    render(<PushCard />);
    await flush();
    expect(screen.getByRole("button", { name: /Turn on daily twist/ })).toBeTruthy();
  });

  it("stays hidden in in-app browsers and when blocked shows how to unblock", async () => {
    setUa(ANDROID + " Pinterest");
    const first = render(<PushCard />);
    await flush();
    expect(first.container.innerHTML).toBe("");
    first.unmount();
    setUa(ANDROID);
    vi.stubGlobal("Notification", { permission: "denied" });
    render(<PushCard />);
    await flush();
    expect(screen.getByText(/blocked for SayTwist/)).toBeTruthy();
  });
});
