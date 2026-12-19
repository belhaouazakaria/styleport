import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { summarizeAdBlockEvents } from "@/lib/adblock-events";

const now = Date.now();

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/admin/ad-blocker" }));
vi.mock("@/components/providers/toast-provider", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/admin/logout-button", () => ({ LogoutButton: () => null }));
vi.mock("@/lib/settings", () => ({ getAppSettings: vi.fn(async () => ({ adsEnabled: true })) }));
vi.mock("@/lib/adblock-events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/adblock-events")>();
  return {
    ...actual,
    getAdBlockNoticeEnabled: vi.fn(async () => true),
    getAdBlockEventStats: vi.fn(async (days: number) =>
      summarizeAdBlockEvents(
        [
          { at: now - 1000, kind: "shown", visitor: "v1", path: "/translators/pirate", host: "saytwist.com" },
          { at: now - 900, kind: "shown", visitor: "v2", path: "/", host: "saytwist.com" },
          { at: now - 800, kind: "disabled", visitor: "v1" },
          { at: now - 700, kind: "skipped", visitor: "v2" },
        ],
        now,
        days,
      ),
    ),
  };
});

describe("admin ad blocker page", () => {
  it("shows shown, disabled, skipped and conversion", async () => {
    const { default: Page } = await import("@/app/(admin)/admin/ad-blocker/page");
    render(await Page({ searchParams: Promise.resolve({ days: "7" }) }));
    expect(screen.getByText("Ad blocker notice is on")).toBeInTheDocument();
    expect(screen.getByText("Times shown", { selector: "p" }).nextSibling).toHaveTextContent("2");
    expect(screen.getByText("Turned it off", { selector: "p" }).nextSibling).toHaveTextContent("1");
    expect(screen.getByText("Skipped", { selector: "p" }).nextSibling).toHaveTextContent("1");
    expect(screen.getByText("Conversion", { selector: "p" }).nextSibling).toHaveTextContent("50%");
    expect(screen.getByText("Last 7 days", { selector: "td" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "/translators/pirate" })).toBeInTheDocument();
  });
});
