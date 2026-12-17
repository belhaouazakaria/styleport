import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => {
  const state = { ledger: new Map<string, Record<string, unknown>>(), conversions: new Map<string, Record<string, unknown>>(), decisions: 0 };
  const candidates = vi.fn();
  const translators = vi.fn();
  const appSetting = {
    findUnique: vi.fn(async ({ where }: { where: { key: string } }) => {
      const value = state.ledger.get(where.key); return value ? { key: where.key, value: structuredClone(value) } : null; }),
    upsert: vi.fn(async ({ where, create, update }: { where: { key: string }; create: { value: Record<string, unknown> }; update: { value: Record<string, unknown> } }) => {
      state.ledger.set(where.key, structuredClone(state.ledger.has(where.key) ? update.value : create.value)); return {}; }),
    update: vi.fn(async ({ where, data }: { where: { key: string }; data: { value: Record<string, unknown> } }) => {
      state.ledger.set(where.key, structuredClone(data.value)); return {}; }),
    updateMany: vi.fn(async ({ where, data }: { where: { key: string; value: { equals: string } }; data: { value: Record<string, unknown> } }) => {
      const cur = state.ledger.get(where.key);
      if (cur && cur.status === where.value.equals) { state.ledger.set(where.key, structuredClone(data.value)); return { count: 1 }; }
      return { count: 0 }; }),
  };
  const tx = {
    appSetting, growthPinterestPin: { update: vi.fn(async () => ({})) }, growthActivity: { create: vi.fn(async () => ({})) },
    $executeRaw: vi.fn(async () => 1),
    growthViralConversion: {
      findUnique: vi.fn(async ({ where }: { where: { conceptId: string } }) => state.conversions.get(where.conceptId) ?? null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { const row = { id: "conv1", ...data }; state.conversions.set(String(data.conceptId), row); return row; }),
    },
    growthDecision: { create: vi.fn(async (_args?: unknown) => { state.decisions++; return { id: "dec1" }; }) },
    growthActivity: { create: vi.fn(async () => ({})) },
  };
  const prisma = {
    $transaction: vi.fn(async (arg: unknown) => Array.isArray(arg) ? Promise.all(arg) : (arg as (t: typeof tx) => unknown)(tx)),
    translator: { findMany: translators, findUnique: vi.fn(async () => null) },
    growthDecision: { findUnique: vi.fn(async () => null) },
    growthPinterestPin: { update: vi.fn(async () => ({})) },
    growthActivity: { create: vi.fn(async () => ({})) },
    appSetting,
  };
  return { state, candidates, translators, prisma, txDecisionCreate: tx.growthDecision.create };
});
vi.mock("@/lib/prisma", () => ({ prisma: m.prisma }));
vi.mock("@/lib/growth/winners/detect", async (orig) => ({ ...(await orig<typeof import("@/lib/growth/winners/detect")>()), findWinnerCandidates: m.candidates }));

import { conceptKeyFor, isAnythingTranslateUrl, isOwnTranslatorUrl, readWinnerThreshold, translatorPinUrl } from "@/lib/growth/winners/detect";
import { matchExistingTranslator, runWinnerSwap } from "@/lib/growth/winners/swap";

const cand = (over = {}) => ({
  pinterestPinId: "111", pinRowId: "row1", accountId: "acc1", accountName: "saytwist",
  title: "Explore Dramatic Spoiled Rich Girl Wording | SayTwist",
  destinationUrl: "https://anythingtranslate.com/translators/dramatic-spoiled-rich-girl-translator/",
  conceptId: "c1", conceptTitle: "Dramatic Spoiled Rich Girl Translator",
  conceptSourceUrl: "https://anythingtranslate.com/translators/dramatic-spoiled-rich-girl-translator/",
  pinTestId: "t1", impressions: 2794, saves: 34, outboundClicks: 72, ...over,
});
const deps = () => ({
  updatePinLink: vi.fn(async () => ({})), notify: vi.fn(async () => true),
  readPinLink: vi.fn(async () => "https://anythingtranslate.com/x"),
  activateTranslator: vi.fn(async () => true), autoEditLink: true,
});

beforeEach(() => { m.state.ledger.clear(); m.state.conversions.clear(); m.state.decisions = 0; vi.clearAllMocks(); });

describe("winner helpers", () => {
  it("defaults the threshold to 500 and honours a valid override", async () => {
    expect(await readWinnerThreshold({})).toBe(500);
    expect(await readWinnerThreshold({ GROWTH_WINNER_IMPRESSION_THRESHOLD: "800" })).toBe(800);
    expect(await readWinnerThreshold({ GROWTH_WINNER_IMPRESSION_THRESHOLD: "5" })).toBe(500);
  });
  it("classifies hosts", () => {
    expect(isAnythingTranslateUrl("https://anythingtranslate.com/translators/a/")).toBe(true);
    expect(isAnythingTranslateUrl("https://evil.com/anythingtranslate.com")).toBe(false);
    expect(isOwnTranslatorUrl("https://translator.whattypeof.com/translators/cat")).toBe(true);
    expect(isOwnTranslatorUrl("https://translator.whattypeof.com/translators")).toBe(false);
    expect(translatorPinUrl("cat-translator")).toBe("https://translator.whattypeof.com/translators/cat-translator");
    expect(() => translatorPinUrl("Bad Slug")).toThrow();
  });
  it("matches an existing translator by name and near-duplicate words", () => {
    const cat = [{ id: "t", name: "Dramatic Spoiled Rich Girl Translator", slug: "dramatic-spoiled-rich-girl-translator", isActive: true }];
    expect(matchExistingTranslator(conceptKeyFor("Dramatic Spoiled Rich Girl Translator", "https://a.com/x"), cat)?.id).toBe("t");
    expect(matchExistingTranslator("spoiled rich girl dramatic", cat)?.id).toBe("t");
    expect(matchExistingTranslator("pirate talk", cat)).toBeNull();
  });
});

describe("runWinnerSwap", () => {
  const active = [{ id: "tr1", name: "Dramatic Spoiled Rich Girl Translator", slug: "dramatic-spoiled-rich-girl-translator", isActive: true }];
  it("swaps the link, notifies, and is idempotent on the second run", async () => {
    m.candidates.mockResolvedValue([cand()]); m.translators.mockResolvedValue(active);
    const d = deps();
    const first = await runWinnerSwap(d);
    expect(first.items[0].outcome).toBe("SWAPPED");
    expect(d.updatePinLink).toHaveBeenCalledWith({ accountId: "acc1", pinterestPinId: "111", link: "https://translator.whattypeof.com/translators/dramatic-spoiled-rich-girl-translator" });
    expect(d.notify).toHaveBeenCalledTimes(1);
    const second = await runWinnerSwap(d);
    expect(second.items[0].outcome).toBe("ALREADY_DONE");
    expect(d.updatePinLink).toHaveBeenCalledTimes(1);
    expect(m.state.decisions).toBe(0); // existing translator: never create a duplicate
  });
  it("skips a Pin whose live link was already changed by hand", async () => {
    m.candidates.mockResolvedValue([cand()]); m.translators.mockResolvedValue(active);
    const d = deps(); d.readPinLink.mockResolvedValue("https://translator.whattypeof.com/translators/dramatic-spoiled-rich-girl-translator");
    const r = await runWinnerSwap(d);
    expect(r.items[0].outcome).toBe("SKIPPED_ALREADY_SWAPPED");
    expect(d.updatePinLink).not.toHaveBeenCalled();
    expect(d.notify).not.toHaveBeenCalled();
  });
  it("creates the translator hand-off exactly once when none exists", async () => {
    m.candidates.mockResolvedValue([cand(), cand({ pinterestPinId: "222", pinRowId: "row2", accountId: "acc2" })]); m.translators.mockResolvedValue([]);
    const d = deps();
    const r = await runWinnerSwap(d);
    expect(r.items.map(i => i.outcome)).toEqual(["PREPARED_WAITING_FOR_TRANSLATOR", "PREPARED_WAITING_FOR_TRANSLATOR"]);
    expect(m.state.decisions).toBe(1); // same concept on two accounts -> one translator decision
    expect(d.updatePinLink).not.toHaveBeenCalled();
  });
  it("hands the executor the winner's exact name so the new translator is not renamed", async () => {
    m.candidates.mockResolvedValue([cand()]); m.translators.mockResolvedValue([]);
    await runWinnerSwap(deps());
    const call = (vi.mocked(m.txDecisionCreate).mock.calls[0]?.[0] ?? {}) as { data?: { evidence?: { exactName?: string; intendedNeed?: string } } };
    expect(call.data?.evidence?.exactName).toBe("Dramatic Spoiled Rich Girl Translator");
    expect(call.data?.evidence?.intendedNeed).toContain('exactly "Dramatic Spoiled Rich Girl Translator"');
  });
  it("activates a qualified draft before swapping, and waits when activation is refused", async () => {
    m.candidates.mockResolvedValue([cand()]); m.translators.mockResolvedValue([{ ...active[0], isActive: false }]);
    const d = deps(); d.activateTranslator.mockResolvedValue(false);
    expect((await runWinnerSwap(d)).items[0].outcome).toBe("WAITING_FOR_ACTIVATION");
    expect(d.updatePinLink).not.toHaveBeenCalled();
    d.activateTranslator.mockResolvedValue(true);
    expect((await runWinnerSwap(d)).items[0].outcome).toBe("SWAPPED");
  });
  it("alerts the owner once, with the reason, when a winner translator cannot be activated", async () => {
    m.candidates.mockResolvedValue([cand()]); m.translators.mockResolvedValue([{ ...active[0], isActive: false }]);
    const d = { ...deps(), activationBlockReason: vi.fn(() => "SEO/editorial limits not met (seoDescription 219/70-170)") };
    d.activateTranslator.mockResolvedValue(false);
    await runWinnerSwap(d);
    expect(d.notify).toHaveBeenCalledTimes(1);
    expect(String(d.notify.mock.calls[0][0])).toContain("seoDescription 219/70-170");
    await runWinnerSwap(d);
    expect(d.notify).toHaveBeenCalledTimes(1); // no hourly repeat
  });
  it("dry run writes nothing", async () => {
    m.candidates.mockResolvedValue([cand()]); m.translators.mockResolvedValue(active);
    const d = deps();
    const r = await runWinnerSwap(d, { dryRun: true });
    expect(r.items[0].outcome).toBe("DRY_RUN_WOULD_SWAP");
    expect(m.prisma.appSetting.upsert).not.toHaveBeenCalled();
    expect(d.updatePinLink).not.toHaveBeenCalled();
  });
  it("keeps the ledger retryable when Pinterest rejects the edit", async () => {
    m.candidates.mockResolvedValue([cand()]); m.translators.mockResolvedValue(active);
    const d = deps(); d.updatePinLink.mockRejectedValueOnce(new Error("boom"));
    expect((await runWinnerSwap(d)).items[0].outcome).toBe("FAILED");
    expect((await runWinnerSwap(d)).items[0].outcome).toBe("SWAPPED");
  });
  it("when Pinterest has not granted pin_edit: notifies once with the link to paste, and does not retry for a day", async () => {
    m.candidates.mockResolvedValue([cand()]); m.translators.mockResolvedValue(active);
    const d = deps();
    const restricted = Object.assign(new Error("restricted feature: pin_edit"), { code: "PINTEREST_RESTRICTED_FEATURE" });
    d.updatePinLink.mockRejectedValue(restricted);
    const first = await runWinnerSwap(d);
    expect(first.items[0].outcome).toBe("NEEDS_MANUAL_LINK");
    expect(d.notify).toHaveBeenCalledTimes(1);
    expect(String(d.notify.mock.calls[0][0])).toContain("https://translator.whattypeof.com/translators/");
    const again = await runWinnerSwap(d);
    expect(again.items[0].outcome).toBe("NEEDS_MANUAL_LINK");
    expect(d.updatePinLink).toHaveBeenCalledTimes(1); // no second Pinterest edit
    expect(d.notify).toHaveBeenCalledTimes(1); // no repeat notice
  });
  it("notify-only (default): never calls Pinterest, sends account, Pin link and new translator link once", async () => {
    m.candidates.mockResolvedValue([cand()]); m.translators.mockResolvedValue(active);
    const d = { ...deps(), autoEditLink: false };
    const first = await runWinnerSwap(d);
    expect(first.items[0].outcome).toBe("NEEDS_MANUAL_LINK");
    expect(d.updatePinLink).not.toHaveBeenCalled();
    expect(d.readPinLink).not.toHaveBeenCalled();
    const msg = String(d.notify.mock.calls[0][0]);
    expect(msg).toContain("saytwist");
    expect(msg).toContain("https://www.pinterest.com/pin/111/");
    expect(msg).toContain("https://translator.whattypeof.com/translators/dramatic-spoiled-rich-girl-translator");
    await runWinnerSwap(d);
    expect(d.notify).toHaveBeenCalledTimes(1);
  });
  it("notify-only keeps the Pin retryable when Discord is unreachable", async () => {
    m.candidates.mockResolvedValue([cand()]); m.translators.mockResolvedValue(active);
    const d = { ...deps(), autoEditLink: false }; d.notify.mockResolvedValueOnce(false);
    const first = await runWinnerSwap(d);
    expect(first.items[0].outcome).not.toBe("NEEDS_MANUAL_LINK");
    const second = await runWinnerSwap(d);
    expect(second.items[0].outcome).toBe("NEEDS_MANUAL_LINK");
    expect(d.notify).toHaveBeenCalledTimes(2);
  });
});

describe("pinterest request budget", () => {
  it("defers winners beyond the per-run Pinterest request cap", async () => {
    const mk = (i: number) => ({ ...cand(), pinterestPinId: "9" + i, pinRowId: "r" + i });
    m.candidates.mockResolvedValue([mk(1), mk(2), mk(3), mk(4)]);
    m.translators.mockResolvedValue([{ id: "tr1", name: "Dramatic Spoiled Rich Girl Translator", slug: "dramatic-spoiled-rich-girl-translator", isActive: true }]);
    const d = deps();
    const r = await runWinnerSwap(d, { maxPinterestRequests: 4 });
    expect(r.items.filter(i => i.outcome === "SWAPPED")).toHaveLength(2);
    expect(r.items.filter(i => i.detail === "DEFERRED_PINTEREST_BUDGET")).toHaveLength(2);
  });
});
