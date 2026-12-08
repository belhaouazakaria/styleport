// @vitest-environment node
import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildGenZHeadline } from "@/lib/growth/creative/genz-editorial";
import { loadUprightFont } from "@/lib/growth/creative/genz-font";
import { layoutGenZHeadline } from "@/lib/growth/creative/genz-renderer";
import { resolveGenZHeadline, sanitizeOverlay, sayTwistHeadline, asGenZHeadlineRole, type GenZHeadlineTextProvider } from "@/lib/growth/creative/genz-headline";

vi.mock("@/lib/prisma", () => ({ prisma: { appSetting: { findUnique: vi.fn(async () => null), upsert: vi.fn(async () => ({})) } } }));

const identity = { name: "Passive Aggressive", description: "Turns plain messages into polite jabs" };
const provider = (text: string): GenZHeadlineTextProvider => ({ generate: async () => text });

describe("Per-account Gen-Z overlay text (no font needed)", () => {
  it("SayTwist headline is deterministic, names the translator and the original line is among the variants", () => {
    expect(sayTwistHeadline("Pirate Speak")).toBe(sayTwistHeadline("Pirate Speak"));
    const all = new Set(["A", "B", "C", "D", "E", "F", "G", "H"].map(n => sayTwistHeadline(n + " Speak")));
    expect(all.size).toBeGreaterThan(1);
    for (const n of ["Pirate Speak", "Cat Translator"]) expect(sayTwistHeadline(n)).toContain(n);
    expect(buildGenZHeadline("Cat Translator")).toBe("Click to translate your text with Cat Translator");
  });
  it("only the three account roles are recognised", () => {
    expect(asGenZHeadlineRole("SAYTWIST_IDEAS")).toBe("SAYTWIST_IDEAS");
    expect(asGenZHeadlineRole("OTHER")).toBeNull();
    expect(asGenZHeadlineRole(undefined)).toBeNull();
  });
  it("sanitizeOverlay normalizes quotes, keeps line groups and rejects bad shapes", () => {
    expect(sanitizeOverlay("What I typed\n“Meeting moved.”\nWhat came out\n“Arrr, three bells.”")).toBe('What I typed\n"Meeting moved."\nWhat came out\n"Arrr, three bells."');
    expect(() => sanitizeOverlay("one line only")).toThrow();
    expect(() => sanitizeOverlay("a\nb\nc\nd\ne")).toThrow();
    expect(() => sanitizeOverlay("x".repeat(60) + "\nshort")).toThrow();
    expect(sanitizeOverlay("a **b**\n<c> d")).toBe("a b\nc d");
  });
  it("an absent role keeps the exact original headline", async () => {
    const font = {} as never;
    expect(await resolveGenZHeadline({ role: undefined, identity, font, config: {} })).toEqual({ headline: "Click to translate your text with Passive Aggressive", source: "TEMPLATE" });
  });
});

const fontPath = process.env.GROWTH_UPRIGHT_FONT_PATH ?? path.join(process.cwd(), "storage/fonts/upright/Upright.otf");
describe.skipIf(!existsSync(fontPath))("Overlay text fits the real Pin layout", () => {
  const ideas = 'What I typed\n"Meeting moved to 3 pm."\nWhat came out\n"Arrr, the council gathers at three bells."';
  const playground = "Think you can be rude\nand still sound polite?\nType something\nand let it sting.";
  it("every SayTwist variant fits, even for long translator names", async () => {
    const font = await loadUprightFont();
    for (const name of ["Pirate Speak", "Yapping Language Style", "Dramatic Spoiled Rich Girl Slang Translator", "Shakespearean Old English Insult Generator"]) {
      const headline = sayTwistHeadline(name);
      const layout = layoutGenZHeadline(headline, font, {});
      expect(layout.bounds.left).toBeGreaterThanOrEqual(69.99); expect(layout.bounds.right).toBeLessThanOrEqual(930.01);
      expect(layout.bounds.top).toBeGreaterThanOrEqual(700); expect(layout.bounds.bottom).toBeLessThanOrEqual(1410);
    }
  });
  it("Ideas BEFORE/AFTER demo and Playground challenge fit inside the safe region as separate line groups", async () => {
    const font = await loadUprightFont();
    for (const text of [ideas, playground]) {
      const layout = layoutGenZHeadline(text, font, {});
      expect(layout.lines.length).toBeGreaterThanOrEqual(4);
      expect(layout.bounds.left).toBeGreaterThanOrEqual(69.99); expect(layout.bounds.right).toBeLessThanOrEqual(930.01);
      expect(layout.bounds.top).toBeGreaterThanOrEqual(700); expect(layout.bounds.bottom).toBeLessThanOrEqual(1410);
    }
    expect(layoutGenZHeadline(ideas, font, {}).lines[0]).toBe("What I typed");
  });
  it("the largest allowed overlay (4 lines, 44 chars each, 120 total) fits", async () => {
    const font = await loadUprightFont();
    const max = ["Before I hit translate my text", "\"Can we talk about this later?\"", "After I hit translate my text", "\"Can this shit wait, I'm busy?\""].join("\n");
    expect(() => layoutGenZHeadline(sanitizeOverlay(max), font, {})).not.toThrow();
  });
  it("AI text is used when it fits, and recorded as AI", async () => {
    const font = await loadUprightFont();
    const result = await resolveGenZHeadline({ role: "SAYTWIST_IDEAS", identity, font, config: {}, provider: provider(ideas), recent: [], decisionId: "gzhl-test" });
    expect(result.source).toBe("AI"); expect(result.headline).toContain("\n");
  });
  it("falls back safely when text is too long, repeated, malformed or the provider fails", async () => {
    const font = await loadUprightFont();
    const base = { identity, font, config: {}, decisionId: "gzhl-test" } as const;
    const tooLong = await resolveGenZHeadline({ ...base, role: "SAYTWIST_PLAYGROUND", provider: provider(("word ".repeat(11) + "\n").repeat(4)), recent: [] });
    expect(tooLong).toEqual({ headline: "Word game: can you decode Passive Aggressive?", source: "FALLBACK" });
    const repeated = await resolveGenZHeadline({ ...base, role: "SAYTWIST_PLAYGROUND", provider: provider(playground), recent: [playground.replace(/\n/g, " / ")] });
    expect(repeated.source).toBe("FALLBACK");
    const malformed = await resolveGenZHeadline({ ...base, role: "SAYTWIST_IDEAS", provider: provider("single line with <b>markup</b>"), recent: [] });
    expect(malformed).toEqual({ headline: "Writing idea: say it your way with Passive Aggressive", source: "FALLBACK" });
    const failing = await resolveGenZHeadline({ ...base, role: "SAYTWIST_IDEAS", provider: { generate: async () => { throw Error("TEXT_REQUEST_ALREADY_ATTEMPTED"); } }, recent: [] });
    expect(failing.source).toBe("FALLBACK");
    const noDecision = await resolveGenZHeadline({ identity, font, config: {}, role: "SAYTWIST_IDEAS" });
    expect(noDecision.source).toBe("FALLBACK");
  });
  it("a very long translator name never produces an unfittable fallback", async () => {
    const font = await loadUprightFont();
    const longName = "Dramatic Spoiled Rich Girl Slang Translator Deluxe Edition";
    const result = await resolveGenZHeadline({ role: "SAYTWIST_PLAYGROUND", identity: { ...identity, name: longName }, font, config: {}, provider: provider("nope") });
    expect(() => layoutGenZHeadline(result.headline, font, {})).not.toThrow();
  });
});
