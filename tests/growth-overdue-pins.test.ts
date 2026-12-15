import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  pubs: vi.fn(), sources: vi.fn(), jobs: vi.fn(), accounts: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: {
  growthPinPublication: { findMany: m.pubs },
  growthViralPinTest: { findMany: m.sources },
  growthJob: { groupBy: m.jobs },
  growthPinterestAccount: { findMany: m.accounts },
} }));
import { checkOverduePins } from "@/lib/growth/winners/overdue";

const now = new Date("2026-12-15T21:00:00Z");
beforeEach(() => { vi.clearAllMocks(); m.pubs.mockResolvedValue([]); m.sources.mockResolvedValue([]); m.jobs.mockResolvedValue([]); m.accounts.mockResolvedValue([]); });

describe("checkOverduePins", () => {
  it("stays silent when nothing is overdue", async () => {
    const notify = vi.fn(async () => true);
    expect(await checkOverduePins(notify, now)).toEqual({ overdue: 0, notified: false });
    expect(notify).not.toHaveBeenCalled();
  });
  it("alerts with the late Pins and the blocking jobs", async () => {
    m.pubs.mockResolvedValue([{ scheduledAt: new Date("2026-12-15T14:00:00Z"), account: { username: "saytwist" }, candidate: { title: "Emo Teen Translator" } }]);
    m.sources.mockResolvedValue([{ scheduledAt: new Date("2026-12-15T16:17:00Z"), title: "Explore Funny German Wording", accountId: "a1" }]);
    m.accounts.mockResolvedValue([{ id: "a1", username: "saytwist" }]);
    m.jobs.mockResolvedValue([{ type: "PINTEREST_ACCOUNT_SYNC", _count: { _all: 2 } }]);
    const notify = vi.fn(async () => true);
    const r = await checkOverduePins(notify, now);
    expect(r).toEqual({ overdue: 2, notified: true });
    const msg = String(notify.mock.calls[0][0]);
    expect(msg).toContain("Emo Teen Translator");
    expect(msg).toContain("Explore Funny German Wording");
    expect(msg).toContain("PINTEREST_ACCOUNT_SYNC");
  });
  it("uses the same text inside a 6 hour window so Discord dedupes it", async () => {
    m.pubs.mockResolvedValue([{ scheduledAt: new Date("2026-12-15T14:00:00Z"), account: { username: "saytwist" }, candidate: { title: "X" } }]);
    const a = vi.fn(async () => true); const b = vi.fn(async () => true);
    await checkOverduePins(a, new Date("2026-12-15T21:00:00Z"));
    await checkOverduePins(b, new Date("2026-12-15T21:00:00Z"));
    expect(a.mock.calls[0][0]).toBe(b.mock.calls[0][0]);
  });
});
