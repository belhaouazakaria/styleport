import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => {
  const store = new Map<string, unknown>();
  const prisma = {
    appSetting: {
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) => store.has(where.key) ? { key: where.key, value: store.get(where.key) } : null),
      findMany: vi.fn(async ({ where }: { where: { key: { startsWith: string } } }) =>
        [...store.entries()].filter(([k]) => k.startsWith(where.key.startsWith)).map(([key, value]) => ({ key, value }))),
      upsert: vi.fn(async ({ where, create }: { where: { key: string }; create: { value: unknown } }) => { store.set(where.key, create.value); return {}; }),
    },
    growthPinterestAccount: { findMany: vi.fn() },
    growthPinCandidate: { findFirst: vi.fn(async () => null) },
    growthPinterestPin: { findMany: vi.fn(async () => [] as { accountId: string; destinationUrl: string | null }[]) },
    growthPinPublication: { findMany: vi.fn(async () => []) },
  };
  return { store, prisma };
});
vi.mock("@/lib/prisma", () => ({ prisma: m.prisma }));
vi.mock("@/lib/growth/pinterest/config", () => ({ hasPinterestScopes: () => true, PINTEREST_CREATE_PIN_SCOPES: [] }));
import { fanoutKey, getWinnerFanoutOverview, readBookedWinnerSlot, runWinnerFanout, type FanoutDeps } from "@/lib/growth/winners/fanout";

const now = new Date("2026-12-16T10:00:00Z");
const tr = { id: "tr1", slug: "shy-anime-translator", name: "Shy Anime Translator" };
const acct = (id: string, role: string | null = "SAYTWIST") => ({ id, username: "u" + id, activeRole: role, grantedScopes: [], boards: [{ id: "b" }] });
const slotFor = (accountId: string, reserved: { scheduledAt: Date }[]) => {
  let at = new Date("2026-12-16T18:00:00Z");
  while (reserved.some(r => r.scheduledAt.getTime() === at.getTime())) at = new Date(at.getTime() + 24 * 3_600_000);
  return { scheduledAt: at };
};
const deps = (over: Partial<FanoutDeps> = {}): FanoutDeps => ({
  now, recommendTiming: vi.fn(async (a: string, _k: string, _n: Date, r: { scheduledAt: Date }[]) => slotFor(a, r)), notify: vi.fn(async () => true), ...over,
});

beforeEach(() => { m.store.clear(); vi.clearAllMocks(); m.prisma.growthPinterestAccount.findMany.mockResolvedValue([acct("a1"), acct("a2", "SAYTWIST_IDEAS"), acct("a3", "SAYTWIST_PLAYGROUND")]); m.prisma.growthPinCandidate.findFirst.mockResolvedValue(null); m.prisma.growthPinterestPin.findMany.mockResolvedValue([]); });

describe("runWinnerFanout", () => {
  it("never books the winner's own account (it already has the Pin), only the other accounts", async () => {
    m.prisma.growthPinterestPin.findMany.mockResolvedValue([{ accountId: "a1", destinationUrl: "https://anythingtranslate.com/translators/shy-anime-translator/" }]);
    const d = deps();
    const items = await runWinnerFanout(tr, d);
    expect(items.map(i => i.outcome)).toEqual(["SKIPPED_SOURCE_ACCOUNT", "BOOKED", "BOOKED"]);
    expect([...m.store.keys()].some(k => k.endsWith(".a1"))).toBe(false);
    const msg = String((d.notify as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(msg).toContain("ua2"); expect(msg).toContain("ua3");
    expect(msg).toContain("ua1: already has a Pin");
  });
  it("a longer slug that merely starts with this slug is not the same translator", async () => {
    m.prisma.growthPinterestPin.findMany.mockResolvedValue([{ accountId: "a1", destinationUrl: "https://x.com/translators/shy-anime-translator-extra/" }]);
    expect((await runWinnerFanout(tr, deps())).map(i => i.outcome)).toEqual(["BOOKED", "BOOKED", "BOOKED"]);
  });
  it("books one place per connected account and notifies once", async () => {
    const d = deps();
    const items = await runWinnerFanout(tr, d);
    expect(items.map(i => i.outcome)).toEqual(["BOOKED", "BOOKED", "BOOKED"]);
    expect(m.store.size).toBe(3);
    expect(d.notify).toHaveBeenCalledTimes(1);
    expect(String((d.notify as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain("needs your approval");
  });
  it("is idempotent: a second run books and notifies nothing new", async () => {
    const d = deps();
    await runWinnerFanout(tr, d);
    const again = await runWinnerFanout(tr, d);
    expect(again.map(i => i.outcome)).toEqual(["ALREADY_BOOKED", "ALREADY_BOOKED", "ALREADY_BOOKED"]);
    expect(d.notify).toHaveBeenCalledTimes(1);
    expect(m.store.size).toBe(3);
  });
  it("skips accounts without a role or a writable board and accounts that already have a Pin for it", async () => {
    m.prisma.growthPinterestAccount.findMany.mockResolvedValue([acct("a1"), acct("a2", null), { ...acct("a3"), boards: [] }]);
    const items = await runWinnerFanout(tr, deps());
    expect(items.map(i => i.outcome)).toEqual(["BOOKED", "SKIPPED_NOT_ELIGIBLE", "SKIPPED_NOT_ELIGIBLE"]);
    m.store.clear(); m.prisma.growthPinCandidate.findFirst.mockResolvedValue({ id: "c" } as never);
    expect((await runWinnerFanout(tr, deps())).every(i => i.outcome === "SKIPPED_EXISTING_PIN" || i.outcome === "SKIPPED_NOT_ELIGIBLE")).toBe(true);
  });
  it("keeps booked places reserved so a second winner gets a different slot", async () => {
    const d = deps();
    await runWinnerFanout(tr, d);
    await runWinnerFanout({ id: "tr2", slug: "x", name: "Other" }, d);
    const a = (m.store.get(fanoutKey("tr1", "a1")) as { scheduledAt: string }).scheduledAt;
    const b = (m.store.get(fanoutKey("tr2", "a1")) as { scheduledAt: string }).scheduledAt;
    expect(a).not.toBe(b);
  });
  it("moves on to the next slot the rotation accepts, and gives up after the try limit", async () => {
    const d = deps({ slotAvailable: vi.fn(async (_a: string, slot: Date) => slot.getUTCDate() >= 18) });
    await runWinnerFanout(tr, d);
    expect((m.store.get(fanoutKey("tr1", "a1")) as { scheduledAt: string }).scheduledAt.slice(0, 10)).toBe("2026-12-18");
    m.store.clear();
    const never = await runWinnerFanout(tr, deps({ slotAvailable: async () => false }));
    expect(never.every(i => i.outcome === "SKIPPED_NOT_ELIGIBLE")).toBe(true);
    expect(m.store.size).toBe(0);
  });
  it("drafts each account's Pin when a generator is supplied, and records a failure without losing the booking", async () => {
    const generate = vi.fn(async ({ accountId }: { accountId: string }) => {
      if (accountId === "a2") throw Error("CONTENT_WORKER_NOT_IDLE");
      return { candidateId: "cand-" + accountId };
    });
    const items = await runWinnerFanout(tr, deps({ generate }));
    expect(items.map(i => i.outcome)).toEqual(["CANDIDATE_READY", "GENERATION_FAILED", "CANDIDATE_READY"]);
    expect((m.store.get(fanoutKey("tr1", "a2")) as { status: string; lastErrorCode: string })).toMatchObject({ status: "BOOKED", lastErrorCode: "CONTENT_WORKER_NOT_IDLE" });
    generate.mockClear();
    await runWinnerFanout(tr, deps({ generate }));
    expect(generate).toHaveBeenCalledTimes(1); // only the failed account is retried
  });
  it("rebooks a place whose slot has passed unused", async () => {
    await runWinnerFanout(tr, deps());
    const later = new Date("2026-12-17T00:00:00Z");
    const items = await runWinnerFanout(tr, deps({ now: later }));
    expect(items.every(i => i.outcome === "BOOKED")).toBe(true);
  });
});

describe("booked slot and overview", () => {
  it("returns the booked slot only while it is in the future", async () => {
    await runWinnerFanout(tr, deps());
    expect((await readBookedWinnerSlot("tr1", "a1", now))?.toISOString()).toBe("2026-12-16T18:00:00.000Z");
    expect(await readBookedWinnerSlot("tr1", "a1", new Date("2026-12-17T00:00:00Z"))).toBeNull();
    expect(await readBookedWinnerSlot("tr1", "nope", now)).toBeNull();
  });
  it("shows each account's next publishing date, preferring the approved publication", async () => {
    await runWinnerFanout(tr, deps({ generate: async ({ accountId }) => ({ candidateId: "cand-" + accountId }) }));
    m.prisma.growthPinPublication.findMany.mockResolvedValue([{ candidateId: "cand-a1", scheduledAt: new Date("2026-12-20T13:00:00Z"), status: "SCHEDULED" }] as never);
    const rows = await getWinnerFanoutOverview(now);
    const a1 = rows.find(r => r.accountId === "a1")!;
    expect(a1.state).toBe("APPROVED"); expect(a1.publishAt).toBe("2026-12-20T13:00:00.000Z");
    expect(rows.find(r => r.accountId === "a2")!.state).toBe("PIN_DRAFTED");
  });
});
