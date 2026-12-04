import { describe, expect, it } from "vitest";

import { isShareMethod, normalizeShareHost, summarizeShareEvents } from "@/lib/share-events";

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 3, 12);

describe("share event stats", () => {
  it("counts windows, methods and top translators", () => {
    const events = [
      { at: now - 1000, slug: "pirate", method: "copy_link" },
      { at: now - 2 * DAY, slug: "pirate", method: "share_sheet" },
      { at: now - 10 * DAY, slug: "jester", method: "pinterest_page" },
      { at: now - 40 * DAY, slug: "jester", method: "pinterest_page" },
    ];
    const stats = summarizeShareEvents(events, now, 4);
    expect(stats.today).toBe(1);
    expect(stats.yesterday).toBe(0);
    expect(stats.week).toBe(2);
    expect(stats.month).toBe(3);
    expect(stats.allTime).toBe(4);
    expect(stats.topTranslators[0]).toEqual({ key: "pirate", today: 1, week: 2, month: 2 });
    expect(stats.byMethod).toHaveLength(3);
    expect(stats.daily).toHaveLength(14);
    expect(stats.daily.at(-1)?.shares).toBe(1);
  });

  it("counts today by calendar day and groups by site", () => {
    const events = [
      { at: now - 3600_000, slug: "pirate", method: "copy_link", host: "translator.whattypeof.com" },
      { at: now - 20 * 3600_000, slug: "pirate", method: "copy_link", host: "saytwist.com" },
      { at: now - 21 * 3600_000, slug: "pirate", method: "copy_link" },
    ];
    const stats = summarizeShareEvents(events, now, 3);
    expect(stats.today).toBe(1);
    expect(stats.yesterday).toBe(2);
    expect(stats.bySite.map((row) => row.key).sort()).toEqual(["saytwist.com", "translator.whattypeof.com", "unknown"]);
    expect(stats.daily.at(-1)?.isToday).toBe(true);
    expect(stats.recent[0].host).toBe("translator.whattypeof.com");
  });

  it("keeps only clean hostnames", () => {
    expect(normalizeShareHost("WWW.SayTwist.com:443")).toBe("saytwist.com");
    expect(normalizeShareHost("a.com, b.com")).toBe("a.com");
    expect(normalizeShareHost("<script>")).toBeNull();
  });

  it("only accepts known methods", () => {
    expect(isShareMethod("copy_link")).toBe(true);
    expect(isShareMethod("<script>")).toBe(false);
    expect(isShareMethod(undefined)).toBe(false);
  });
});
