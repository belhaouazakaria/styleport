import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AddToHomeLink } from "@/components/pwa/add-to-home-link";
import { SHOW_INSTALL_EVENT } from "@/lib/engagement";

function setUa(ua: string) {
  Object.defineProperty(window.navigator, "userAgent", { value: ua, configurable: true });
}

describe("AddToHomeLink", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows on phones and asks the prompt to open", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    setUa("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Pinterest for iOS");
    const heard = vi.fn();
    window.addEventListener(SHOW_INSTALL_EVENT, heard);
    render(<AddToHomeLink />);
    act(() => (screen.getByRole("button", { name: "Add to home screen" }) as HTMLButtonElement).click());
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener(SHOW_INSTALL_EVENT, heard);
  });

  it("stays hidden on desktop and once installed", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    setUa("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120");
    const { container, unmount } = render(<AddToHomeLink />);
    expect(container.textContent).toBe("");
    unmount();
    setUa("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1");
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const second = render(<AddToHomeLink />);
    expect(second.container.textContent).toBe("");
  });
});
