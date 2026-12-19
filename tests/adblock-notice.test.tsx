import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ADBLOCK_RECHECK_KEY,
  ADBLOCK_SKIP_COOLDOWN_MS,
  ADBLOCK_STORAGE_KEY,
  decideNotice,
  parseNoticeState,
  shouldRunOnPath,
  skipNotice,
} from "@/lib/adblock-notice";
import {
  isAdBlockEventKind,
  normalizeEventPath,
  normalizeVisitorId,
  summarizeAdBlockEvents,
  type AdBlockEventRow,
} from "@/lib/adblock-events";

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 19, 12);
const fresh = { visitor: "abcdef1234", skippedUntil: 0, flagged: false };

describe("ad blocker notice decisions", () => {
  it("shows the notice when a blocker is found and remembers it", () => {
    const decision = decideNotice({ state: fresh, blocked: true, rechecking: false, now });
    expect(decision.show).toBe(true);
    expect(decision.state.flagged).toBe(true);
  });

  it("stays away for a day after a skip", () => {
    const skipped = skipNotice(fresh, now);
    expect(skipped.skippedUntil).toBe(now + ADBLOCK_SKIP_COOLDOWN_MS);
    expect(decideNotice({ state: skipped, blocked: true, rechecking: false, now: now + DAY - 1 }).show).toBe(false);
    expect(decideNotice({ state: skipped, blocked: true, rechecking: false, now: now + DAY + 1 }).show).toBe(true);
  });

  it("counts disabled after the re-check passes, and says it's still on when it doesn't", () => {
    const off = decideNotice({ state: { ...fresh, flagged: true }, blocked: false, rechecking: true, now });
    expect(off).toMatchObject({ show: false, event: "disabled" });
    expect(off.state.flagged).toBe(false);
    expect(decideNotice({ state: fresh, blocked: true, rechecking: true, now })).toMatchObject({ show: true, stillOn: true });
  });

  it("counts a later visit without a blocker as recovered, once", () => {
    const first = decideNotice({ state: { ...fresh, flagged: true }, blocked: false, rechecking: false, now });
    expect(first).toMatchObject({ show: false, event: "recovered" });
    expect(decideNotice({ state: first.state, blocked: false, rechecking: false, now })).toMatchObject({ event: null });
  });

  it("parses stored state defensively", () => {
    expect(parseNoticeState("not json", () => "generated01")).toEqual({ visitor: "generated01", skippedUntil: 0, flagged: false });
    expect(parseNoticeState(JSON.stringify({ visitor: "bad id!", skippedUntil: 5, flagged: true }), () => "generated01")).toEqual({
      visitor: "generated01",
      skippedUntil: 5,
      flagged: true,
    });
  });

  it("never runs on admin or login pages", () => {
    expect(shouldRunOnPath("/")).toBe(true);
    expect(shouldRunOnPath("/translators/pirate")).toBe(true);
    expect(shouldRunOnPath("/admin/ad-blocker")).toBe(false);
    expect(shouldRunOnPath("/login")).toBe(false);
  });
});

describe("ad blocker event validation and stats", () => {
  it("accepts only known kinds, clean visitor ids and paths", () => {
    expect(isAdBlockEventKind("shown")).toBe(true);
    expect(isAdBlockEventKind("clicked")).toBe(false);
    expect(normalizeVisitorId("ABCdef123456")).toBe("abcdef123456");
    expect(normalizeVisitorId("x")).toBeNull();
    expect(normalizeVisitorId("<script>alert(1)</script>")).toBeNull();
    expect(normalizeEventPath("/translators/pirate?utm=x")).toBe("/translators/pirate");
    expect(normalizeEventPath("https://evil.com")).toBeNull();
    expect(normalizeEventPath("/a b")).toBeNull();
  });

  it("summarizes windows, unique visitors and top pages", () => {
    const events: AdBlockEventRow[] = [
      { at: now - 1000, kind: "shown", visitor: "v1", path: "/", host: "saytwist.com" },
      { at: now - 900, kind: "shown", visitor: "v1", path: "/", host: "saytwist.com" },
      { at: now - 800, kind: "disabled", visitor: "v1" },
      { at: now - 2 * DAY, kind: "shown", visitor: "v2", path: "/translators/pirate" },
      { at: now - 2 * DAY, kind: "skipped", visitor: "v2" },
      { at: now - 10 * DAY, kind: "shown", visitor: "v3", path: "/translators/pirate" },
      { at: now - 9 * DAY, kind: "recovered", visitor: "v3" },
      { at: now - 40 * DAY, kind: "shown", visitor: "v4", path: "/" },
    ];
    const stats = summarizeAdBlockEvents(events, now, 30);
    expect(stats.today).toMatchObject({ shown: 2, disabled: 1, uniqueShown: 1, uniqueConverted: 1 });
    expect(stats.week).toMatchObject({ shown: 3, skipped: 1, disabled: 1, uniqueShown: 2 });
    expect(stats.range).toMatchObject({ shown: 4, skipped: 1, disabled: 1, recovered: 1, uniqueShown: 3, uniqueConverted: 2 });
    expect(stats.daily).toHaveLength(30);
    expect(stats.daily.at(-1)).toMatchObject({ isToday: true, shown: 2, disabled: 1 });
    expect(stats.topPages[0]).toEqual({ key: "/", shown: 2 });
    expect(stats.topPages[1]).toEqual({ key: "/translators/pirate", shown: 2 });
    expect(stats.bySite.map((row) => row.key).sort()).toEqual(["saytwist.com", "unknown"]);
  });
});

vi.mock("next/navigation", () => ({ usePathname: () => "/translators/pirate" }));
vi.mock("@/lib/adblock-notice", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/adblock-notice")>();
  return { ...actual, detectAdBlocker: vi.fn(async () => true) };
});

describe("<AdBlockNotice />", () => {
  const fetchMock = vi.fn(async () => new Response("{}"));

  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const sentKinds = () =>
    fetchMock.mock.calls.map((call) => JSON.parse(String((call as unknown as [string, RequestInit])[1].body)).kind as string);

  it("hides the skip button for 10 seconds, then a skip is remembered for a day", async () => {
    const { AdBlockNotice } = await import("@/components/shared/adblock-notice");
    render(<AdBlockNotice enabled />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("I turned it off ✨")).toBeInTheDocument();
    expect(screen.queryByText("nah, maybe later")).not.toBeInTheDocument();
    expect(sentKinds()).toEqual(["shown"]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(screen.queryByText("nah, maybe later")).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_100);
    });
    fireEvent.click(screen.getByText("nah, maybe later"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(sentKinds()).toEqual(["shown", "skipped"]);
    const stored = JSON.parse(window.localStorage.getItem(ADBLOCK_STORAGE_KEY) ?? "{}");
    expect(stored.skippedUntil).toBeGreaterThan(Date.now() + DAY - 60_000);
  });

  it("shows the still-on message after a failed re-check", async () => {
    window.sessionStorage.setItem(ADBLOCK_RECHECK_KEY, "1");
    const { AdBlockNotice } = await import("@/components/shared/adblock-notice");
    render(<AdBlockNotice enabled />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });
    expect(screen.getByText("bestie it's still on")).toBeInTheDocument();
  });

  it("does nothing when turned off", async () => {
    const { AdBlockNotice } = await import("@/components/shared/adblock-notice");
    render(<AdBlockNotice enabled={false} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
