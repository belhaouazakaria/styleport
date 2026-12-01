import { describe, expect, it } from "vitest";

import { buildPerformanceIdea, rankTopTranslators } from "@/lib/growth/translator/performance-idea";

const row = (slug: string, over: Partial<{ impressions: number; saves: number; pinClicks: number; outboundClicks: number }> = {}) => ({
  slug, name: slug.replace(/-/g, " ") + " Translator",
  impressions: 1000, saves: 0, pinClicks: 0, outboundClicks: 0, ...over,
});

describe("daily translator idea from top performers", () => {
  it("ranks by outbound clicks, saves and clicks and ignores low-traffic pages", () => {
    const ranked = rankTopTranslators([
      row("pirate", { outboundClicks: 10 }),
      row("jester", { outboundClicks: 40, saves: 5 }),
      row("viking", { saves: 30 }),
      row("tiny", { impressions: 50, outboundClicks: 500 }),
      row("flat"),
    ]);
    expect(ranked.map((item) => item.slug)).toEqual(["jester", "viking", "pirate"].slice(0, 3));
    expect(ranked.some((item) => item.slug === "tiny")).toBe(false);
  });

  it("builds a brief for a new, different translator for the same audience", () => {
    const idea = buildPerformanceIdea([row("jester", { outboundClicks: 40 }), row("pirate", { outboundClicks: 10 })]);
    expect(idea?.clusterName).toBe("Fresh twist for fans of jester");
    expect(idea?.intendedNeed).toContain("jester, pirate");
    expect(idea?.intendedNeed).toContain("clearly different persona");
    expect(idea?.winners[0]).toMatchObject({ slug: "jester" });
  });

  it("returns nothing without real performance data", () => {
    expect(buildPerformanceIdea([])).toBeNull();
    expect(buildPerformanceIdea([row("flat")])).toBeNull();
  });
});
