import { describe, expect, it } from "vitest";

import { buildDailyPushMessage, pickDailyTranslator } from "@/lib/push/daily-message";

const make = (slug: string) => ({ slug, name: slug, shortDescription: "d", example: null });

describe("daily push message", () => {
  it("rotates through every eligible translator before repeating", () => {
    const list = ["c", "a", "b"].map(make);
    const day = (n: number) => new Date(n * 86_400_000 + 3_600_000);
    const picks = [0, 1, 2, 3].map((n) => pickDailyTranslator(list, day(n))?.slug);
    expect(new Set(picks.slice(0, 3)).size).toBe(3);
    expect(picks[3]).toBe(picks[0]);
  });

  it("returns null when there is nothing to promote", () => {
    expect(pickDailyTranslator([], new Date())).toBeNull();
  });

  it("builds a short message with a tracked same-origin link", () => {
    const message = buildDailyPushMessage({
      slug: "pirate-translator",
      name: "Pirate Translator",
      shortDescription: "Talk like a pirate.",
      example: { originalText: "Hello my friend, how are you today?", transformedText: "Ahoy matey, how be ye this fine day?" },
    });
    expect(message.title).toBe("Today's twist: Pirate Translator");
    expect(message.body).toContain("Ahoy matey");
    expect(message.url.startsWith("/translators/pirate-translator?utm_source=push")).toBe(true);
    expect(message.body.length).toBeLessThan(140);
  });

  it("falls back to the description when there is no example", () => {
    const message = buildDailyPushMessage({ slug: "x", name: "X", shortDescription: "A short description.", example: null });
    expect(message.body).toBe("A short description.");
  });

  it("features the newest translator created in the last 36 hours", () => {
    const now = new Date("2026-12-01T15:00:00Z");
    const list = [
      { ...make("a"), createdAt: new Date("2026-11-20T08:00:00Z") },
      { ...make("fresh"), createdAt: new Date("2026-12-01T06:05:00Z") },
      { ...make("older-fresh"), createdAt: new Date("2026-11-30T09:00:00Z") },
    ];
    expect(pickDailyTranslator(list, now)?.slug).toBe("fresh");
    expect(pickDailyTranslator(list.slice(0, 1), now)?.slug).toBe("a");
  });
});
