import { describe, expect, it } from "vitest";
import { replaceEmDashes } from "@/lib/growth/translator/generation";
import { validateTranslatorQuality } from "@/lib/growth/translator/quality";

describe("em dash cleanup before quality validation", () => {
  it("replaces em dashes in nested strings and leaves everything else alone", () => {
    const out = replaceEmDashes({ a: "Well — hello", b: ["x—y", 3, null], c: { d: "no dash - here", e: true } });
    expect(out).toEqual({ a: "Well, hello", b: ["x, y", 3, null], c: { d: "no dash - here", e: true } });
    expect(JSON.stringify(out)).not.toContain("—");
  });
  it("keeps the quality rule itself unchanged", () => {
    const src = validateTranslatorQuality.toString();
    expect(src).toContain("EM_DASH");
  });
});

import { isWinnerDecisionEvidence } from "@/lib/growth/economics/content-quotas";

describe("winner translators skip the daily cap", () => {
  it("recognises winner decision evidence only when explicitly marked", () => {
    expect(isWinnerDecisionEvidence({ winnerSwap: true })).toBe(true);
    expect(isWinnerDecisionEvidence({ winnerSwap: "true" })).toBe(false);
    expect(isWinnerDecisionEvidence({})).toBe(false);
    expect(isWinnerDecisionEvidence(null)).toBe(false);
    expect(isWinnerDecisionEvidence([{ winnerSwap: true }])).toBe(false);
  });
});
