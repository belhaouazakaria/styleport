import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prepare: vi.fn(),
  prisma: {
    growthViralProgramSettings: { findUnique: vi.fn() },
    growthViralPinTest: { count: vi.fn() },
    growthViralConcept: { findMany: vi.fn() },
    translator: { findMany: vi.fn() },
    growthAiBudgetReservation: { findMany: vi.fn() },
    growthActivity: { create: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/growth/portfolio/daily-rotation-store", () => ({
  readDailyRotation: vi.fn().mockResolvedValue({ accountId: "acc", source: 2 }),
}));
vi.mock("@/lib/growth/viral/source-publishing", () => ({
  prepareOriginalSourcePinDraft: mocks.prepare,
}));

import { GrowthBudgetBlockedError } from "@/lib/growth/economics/reservations";
import { prepareDailySourceCreativeDrafts } from "@/lib/growth/viral/daily-source-drafts";
import { reasonCode } from "@/lib/growth/operations/idle-wait";

const concept = (id: string, title: string) => ({
  id,
  title,
  sourceUrl: `https://anythingtranslate.com/translators/${id}-translator/`,
});

describe("anythingtranslate source share", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.growthViralProgramSettings.findUnique.mockResolvedValue({ mode: "ACTIVE" });
    mocks.prisma.growthViralPinTest.count.mockResolvedValue(0);
    mocks.prisma.translator.findMany.mockResolvedValue([]);
    mocks.prisma.growthAiBudgetReservation.findMany.mockResolvedValue([]);
    mocks.prisma.growthActivity.create.mockResolvedValue({});
    mocks.prisma.growthViralConcept.findMany.mockResolvedValue([
      concept("aaaaaaaaaa1", "Pirate Slang Translator"),
      concept("aaaaaaaaaa2", "Poetic Shakespearean Translator"),
      concept("aaaaaaaaaa3", "Cowboy Western Slang Translator"),
      concept("aaaaaaaaaa4", "Victorian Formal Translator"),
    ]);
  });

  it("tries the next concept when the image provider refuses one", async () => {
    mocks.prepare
      .mockRejectedValueOnce(new GrowthBudgetBlockedError("IMAGE_PROVIDER_REJECTED"))
      .mockResolvedValueOnce({ id: "draft" });
    const result = await prepareDailySourceCreativeDrafts(new Date("2026-12-06T10:00:00Z"), true);
    expect(result.status).toBe("PREPARED");
    expect(result.created).toBe(1);
    expect(mocks.prepare).toHaveBeenCalledTimes(2);
    expect(mocks.prisma.growthActivity.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "SOURCE_DRAFT_SKIPPED" }),
      }),
    );
  });

  it("caps failed attempts so a bad provider day cannot burn the budget", async () => {
    mocks.prepare.mockRejectedValue(new GrowthBudgetBlockedError("IMAGE_PROVIDER_OUTCOME_UNKNOWN"));
    const result = await prepareDailySourceCreativeDrafts(new Date("2026-12-06T10:00:00Z"), true);
    expect(result.status).toBe("NO_QUALIFIED_SOURCE");
    expect(mocks.prepare).toHaveBeenCalledTimes(2);
  });

  it("still stops on spend-limit or configuration failures", async () => {
    mocks.prepare.mockRejectedValue(new GrowthBudgetBlockedError("DAILY_IMAGE_LIMIT_REACHED"));
    await expect(
      prepareDailySourceCreativeDrafts(new Date("2026-12-06T10:00:00Z"), true),
    ).rejects.toThrow("DAILY_IMAGE_LIMIT_REACHED");
    expect(mocks.prepare).toHaveBeenCalledTimes(1);
  });

  it("reports the blocked-spend reason instead of UNEXPECTED_ERROR", () => {
    expect(reasonCode(new GrowthBudgetBlockedError("IMAGE_PROVIDER_REJECTED"))).toBe("IMAGE_PROVIDER_REJECTED");
  });
});
