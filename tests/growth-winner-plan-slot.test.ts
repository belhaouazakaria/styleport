import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  prisma: {
    growthPinCandidate: { findFirst: vi.fn() },
    growthPinterestAccount: { findMany: vi.fn() },
    growthPinterestBoard: { findMany: vi.fn() },
    appSetting: { findUnique: vi.fn() },
    growthPinterestPin: { findMany: vi.fn(async () => []) },
    growthPinPublication: { findMany: vi.fn(async () => []) },
    growthLearningRun: { findFirst: vi.fn(async () => null) },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: m.prisma }));
import { recommendPinApprovalPlan } from "@/lib/growth/publishing/service";
import { PINTEREST_CREATE_PIN_SCOPES } from "@/lib/growth/pinterest/config";
import { exactWinnerName } from "@/lib/growth/translator/service";

const now = new Date("2026-12-16T10:00:00Z");
beforeEach(() => {
  vi.clearAllMocks();
  m.prisma.growthPinterestAccount.findMany.mockResolvedValue([{ id: "a1", activeRole: "SAYTWIST", grantedScopes: [...PINTEREST_CREATE_PIN_SCOPES] }]);
  m.prisma.growthPinterestBoard.findMany.mockResolvedValue([{ id: "tb", name: "Translator", description: "" }]);
});
const candidate = (translatorId: string | null) => ({ id: "c1", accountId: "a1", boardId: null, destinationKind: "TRANSLATOR", title: "Shy Anime", topic: "t", description: "d", destinationPath: "/translators/shy-anime-translator", translatorId });

describe("approval plan honours the booked winner slot", () => {
  it("uses the booked place for a winner translator Pin", async () => {
    m.prisma.growthPinCandidate.findFirst.mockResolvedValue(candidate("tr1"));
    m.prisma.appSetting.findUnique.mockResolvedValue({ key: "k", value: { scheduledAt: "2026-12-18T18:00:00.000Z" } });
    const plan = await recommendPinApprovalPlan("c1", now);
    expect(plan.scheduledAt.toISOString()).toBe("2026-12-18T18:00:00.000Z");
  });
  it("falls back to the normal planner when the booked place has passed or none exists", async () => {
    m.prisma.growthPinCandidate.findFirst.mockResolvedValue(candidate("tr1"));
    m.prisma.appSetting.findUnique.mockResolvedValue({ key: "k", value: { scheduledAt: "2026-12-15T18:00:00.000Z" } });
    const plan = await recommendPinApprovalPlan("c1", now);
    expect(plan.scheduledAt.getTime()).toBeGreaterThan(now.getTime());
    expect(plan.scheduledAt.toISOString()).not.toBe("2026-12-15T18:00:00.000Z");
    m.prisma.appSetting.findUnique.mockResolvedValue(null);
    expect((await recommendPinApprovalPlan("c1", now)).scheduledAt.getTime()).toBeGreaterThan(now.getTime());
  });
});

describe("exact winner name", () => {
  it("returns the trimmed concept title and ignores missing or out-of-range values", () => {
    expect(exactWinnerName({ exactName: "  Shy Anime Translator " })).toBe("Shy Anime Translator");
    expect(exactWinnerName({})).toBeNull();
    expect(exactWinnerName(null)).toBeNull();
    expect(exactWinnerName({ exactName: "ab" })).toBeNull();
    expect(exactWinnerName({ exactName: "x".repeat(121) })).toBeNull();
  });
});
