import { describe, expect, it } from "vitest";
import { pickDiverseSources, sourceFamilyKey } from "@/lib/growth/viral/rating";

describe("source concept diversity", () => {
  it("treats year variants as one family", () => {
    expect(sourceFamilyKey("1964 Slang Translator")).toBe(sourceFamilyKey("1955 Slang Translator"));
    expect(sourceFamilyKey("Dramatic Poet Translator")).not.toBe(sourceFamilyKey("Dramatic Posh Translator"));
  });
  it("offers one per family and skips blocked families", () => {
    const items = ["1964 Slang Translator", "1955 Slang Translator", "Dramatic Poet Translator", "Shy Anime Translator"].map(title => ({ title }));
    expect(pickDiverseSources(items, new Set(), 5).map(i => i.title)).toEqual(["1964 Slang Translator", "Dramatic Poet Translator", "Shy Anime Translator"]);
    expect(pickDiverseSources(items, new Set([sourceFamilyKey("1937 Slang Translator")]), 5).map(i => i.title)).toEqual(["Dramatic Poet Translator", "Shy Anime Translator"]);
    expect(pickDiverseSources(items, new Set(), 2)).toHaveLength(2);
  });
});
