import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InstallCard } from "@/components/pwa/install-card";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36";
const DESKTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36";

function setUa(ua: string) {
  Object.defineProperty(window.navigator, "userAgent", { value: ua, configurable: true });
}
function standalone(on: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: on, media: query, addEventListener() {}, removeEventListener() {} }));
}

describe("InstallCard", () => {
  beforeEach(() => {
    window.localStorage.clear();
    standalone(false);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("always shows the iPhone guide, with the current Safari steps", () => {
    setUa(IPHONE);
    render(<InstallCard />);
    expect(screen.getByText("Keep SayTwist on your home screen")).toBeTruthy();
    expect(screen.getByText(/••• button/)).toBeTruthy();
    expect(screen.getByText(/Add to Home Screen/)).toBeTruthy();
    expect(screen.getByText(/View More/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows Chrome steps on Android until the browser offers one-tap install", () => {
    setUa(ANDROID);
    render(<InstallCard />);
    expect(screen.getByText(/Add to Home screen/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add to home screen/i })).toBeNull();
  });

  it("offers one-tap install once Chrome allows it", async () => {
    setUa(ANDROID);
    render(<InstallCard />);
    const prompt = vi.fn(async () => undefined);
    const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
      prompt,
      userChoice: Promise.resolve({ outcome: "accepted" as const }),
    });
    act(() => { window.dispatchEvent(event); });
    const button = await screen.findByRole("button", { name: /Add to home screen/i });
    await act(async () => { button.click(); });
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it("asks in-app visitors to open the real browser first", () => {
    setUa(IPHONE + " Pinterest for iOS");
    render(<InstallCard />);
    expect(screen.getByRole("button", { name: "Open in Safari" })).toBeTruthy();
    expect(screen.queryByText(/••• button/)).toBeNull();
  });

  it("stays hidden on desktop and once installed", () => {
    setUa(DESKTOP);
    const desktop = render(<InstallCard />);
    expect(desktop.container.firstChild).toBeNull();
    desktop.unmount();

    setUa(IPHONE);
    standalone(true);
    const installed = render(<InstallCard />);
    expect(installed.container.firstChild).toBeNull();
    installed.unmount();

    standalone(false);
    window.localStorage.setItem("saytwist:pwa-installed", "1");
    const flagged = render(<InstallCard />);
    expect(flagged.container.firstChild).toBeNull();
  });
});
