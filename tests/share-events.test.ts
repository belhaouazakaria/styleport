import { describe, expect, it } from "vitest";

import { isShareMethod, summarizeShareEvents } from "@/lib/share-events";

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
    expect(stats.day).toBe(1);
    expect(stats.week).toBe(2);
    expect(stats.month).toBe(3);
    expect(stats.allTime).toBe(4);
    expect(stats.topTranslators[0]).toEqual({ slug: "pirate", shares: 2 });
    expect(stats.byMethod).toHaveLength(3);
    expect(stats.daily).toHaveLength(14);
    expect(stats.daily.at(-1)?.shares).toBe(1);
  });

  it("only accepts known methods", () => {
    expect(isShareMethod("copy_link")).toBe(true);
    expect(isShareMethod("<script>")).toBe(false);
    expect(isShareMethod(undefined)).toBe(false);
  });
});
