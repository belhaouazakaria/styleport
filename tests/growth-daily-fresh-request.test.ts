// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { creativeGenerationRequestSchema } from "@/lib/growth/creative/contracts";
import { dailyPinConceptRequest } from "@/lib/growth/creative/design-policy";

const base = { targetKind: "TRANSLATOR", targetId: "t1", useAiExample: false, accountId: "a1", creativeModelVersion: "creative_lab_v1" };

describe("daily fresh creative request under the design lock", () => {
  it("accepts the Gen-Z request the daily job sends and rejects the retired BEFORE_AFTER concept", () => {
    expect(creativeGenerationRequestSchema.safeParse({ ...base, archetype: "V1_CONTROL", designStyle: "genz_editorial" }).success).toBe(true);
    expect(creativeGenerationRequestSchema.safeParse({ ...base, archetype: "BEFORE_AFTER" }).success).toBe(false);
  });
  it("the shared helper always yields a request the schema accepts", () => {
    expect(creativeGenerationRequestSchema.safeParse({ ...base, ...dailyPinConceptRequest({}) }).success).toBe(true);
    vi.stubEnv("GROWTH_PIN_DESIGN_RESTRICTION", "off");
    try { expect(creativeGenerationRequestSchema.safeParse({ ...base, ...dailyPinConceptRequest() }).success).toBe(true); }
    finally { vi.unstubAllEnvs(); }
  });
  it("with the lock off the old concept is accepted again", () => {
    vi.stubEnv("GROWTH_PIN_DESIGN_RESTRICTION", "off");
    try { expect(creativeGenerationRequestSchema.safeParse({ ...base, archetype: "BEFORE_AFTER" }).success).toBe(true); }
    finally { vi.unstubAllEnvs(); }
  });
  it("the daily worker builds its request from the lock state", () => {
    const worker = readFileSync("workers/growth-daily-fresh-creatives.ts", "utf8");
    expect(worker).toContain("...dailyPinConceptRequest()");
    expect(readFileSync("lib/growth/portfolio/request-daily-pin-gap-fill.ts", "utf8")).toContain("...dailyPinConceptRequest()");
  });
});
