import { describe, expect, it } from "vitest";
import { validateTranslatorQuality } from "@/lib/growth/translator/quality";
import { STYLE_QUALITY_RULES, buildTranslatorPrompts } from "@/lib/prompt-builder";

const base = {
  name: "Shy Anime Translator", slug: "shy-anime-translator", title: "Shy Anime Translator", subtitle: "Make your text shy and sweet",
  shortDescription: "Rewrite any message in a shy anime voice with soft hesitation and sweet reactions for chats and captions.",
  sourceLabel: "Normal text", targetLabel: "Shy anime", iconName: "Sparkles",
  promptSystem: "You rewrite text in a shy anime voice. Preserve the original meaning, facts, and intent of the text.",
  promptInstructions: "Rewrite the input with soft hesitation. Keep every fact.",
  seoTitle: "Shy Anime Translator", seoDescription: "Turn any text into a shy anime voice.",
  modelOverride: "", isActive: false, isFeatured: false, showModeSelector: false, showSwap: true, showExamples: true, sortOrder: 0,
  categoryIds: [], primaryCategoryId: "c", modes: [{ key: "a", label: "A", instruction: "x", sortOrder: 1 }], examples: [],
} as never;
const codes = (over: Record<string, unknown>) =>
  validateTranslatorQuality({ ...(base as object), ...over } as never, { activeCategoryIds: new Set(["c"]) }).diagnostics.map(d => d.code);

describe("prompt quality rules", () => {
  it("flags an uncapped catchphrase checklist like the old Percy Jackson prompt", () => {
    const old = "You may include phrases like 'by the gods,' 'Olympus,' 'half-blood,' 'Camp Half-Blood,' 'seaweed brain' when they fit naturally.";
    expect(codes({ promptSystem: base.promptSystem + " " + old })).toContain("CATCHPHRASE_CHECKLIST");
  });
  it("accepts a capped flavor list and a prompt without lists", () => {
    const capped = "Optional flavor: 'Olympus,' 'seaweed brain,' 'quest,' 'camp.' Use each at most once or twice per output.";
    expect(codes({ promptSystem: base.promptSystem + " " + capped })).not.toContain("CATCHPHRASE_CHECKLIST");
    expect(codes({})).not.toContain("CATCHPHRASE_CHECKLIST");
  });
});

describe("runtime style quality rules", () => {
  it("adds the anti-repetition rules to every forward translation", () => {
    const { systemPrompt } = buildTranslatorPrompts({
      translator: { promptSystem: "Be a pirate.", promptInstructions: "Rewrite.", modes: [], showModeSelector: false } as never, userText: "hi",
    });
    for (const rule of STYLE_QUALITY_RULES) expect(systemPrompt).toContain(rule);
    expect(systemPrompt).toContain("Never return the input unchanged");
    expect(systemPrompt).toContain("Be a pirate.");
  });
});
