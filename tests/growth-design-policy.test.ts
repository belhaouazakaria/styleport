import { afterEach, describe, expect, it } from "vitest";
import { creativeGenerationRequestSchema } from "@/lib/growth/creative/contracts";
import { isArchetypeAllowedByDesignPolicy, pinDesignRestrictionEnabled } from "@/lib/growth/creative/design-policy";
import { resolvePinDesignStyle } from "@/lib/growth/creative/genz-editorial";

const base = { targetKind: "TRANSLATOR", targetId: "abc123", creativeModelVersion: "creative_lab_v1" };
afterEach(() => { delete process.env.GROWTH_PIN_DESIGN_RESTRICTION; });

describe("pin design restriction", () => {
  it("is on by default and reversible", () => {
    expect(pinDesignRestrictionEnabled({})).toBe(true);
    expect(pinDesignRestrictionEnabled({ GROWTH_PIN_DESIGN_RESTRICTION: "off" })).toBe(false);
  });
  it("allows only the translator poster archetype", () => {
    for (const a of ["TYPOGRAPHY_LED", "EDITORIAL_LIST", "CONVERSATION_CHAT", "SCENE_BASED", "BEFORE_AFTER", "MINIMAL_STATEMENT"])
      expect(isArchetypeAllowedByDesignPolicy(a, {})).toBe(false);
    expect(isArchetypeAllowedByDesignPolicy("V1_CONTROL", {})).toBe(true);
    expect(isArchetypeAllowedByDesignPolicy("BEFORE_AFTER", { GROWTH_PIN_DESIGN_RESTRICTION: "off" })).toBe(true);
  });
  it("defaults every account role to Gen-Z Editorial", () => {
    for (const role of ["SAYTWIST", "SAYTWIST_IDEAS", "SAYTWIST_PLAYGROUND", null])
      expect(resolvePinDesignStyle(role as string | null)).toBe("genz_editorial");
    process.env.GROWTH_PIN_DESIGN_RESTRICTION = "off";
    expect(resolvePinDesignStyle("SAYTWIST_IDEAS")).toBe("legacy");
  });
  it("rejects AI archetypes in the Creative Lab contract unless restored", () => {
    expect(creativeGenerationRequestSchema.safeParse({ ...base, archetype: "BEFORE_AFTER" }).success).toBe(false);
    expect(creativeGenerationRequestSchema.safeParse({ ...base, archetype: "SCENE_BASED" }).success).toBe(false);
    expect(creativeGenerationRequestSchema.safeParse({ ...base, archetype: "V1_CONTROL" }).success).toBe(true);
    process.env.GROWTH_PIN_DESIGN_RESTRICTION = "off";
    expect(creativeGenerationRequestSchema.safeParse({ ...base, archetype: "BEFORE_AFTER", useAiExample: false }).success).toBe(true);
  });
});
