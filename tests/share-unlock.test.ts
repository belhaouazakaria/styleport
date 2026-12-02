import { beforeEach, describe, expect, it, vi } from "vitest";

import { EMPTY_GATE, isLocked, parseGate, registerResult, unlockResult, type GateConfig } from "@/lib/share-unlock/gate";

const config: GateConfig = { enabled: true, freeResults: 2, passHours: 4 };

describe("share gate frequency", () => {
  it("locks every third result when two are free", () => {
    let state = EMPTY_GATE;
    const locks: boolean[] = [];
    for (let i = 1; i <= 6; i++) {
      state = registerResult(state, config, `result ${i}`, 1_000);
      locks.push(state.lockedOutput !== null);
    }
    expect(locks).toEqual([false, false, true, false, false, true]);
  });

  it("never locks when disabled", () => {
    let state = EMPTY_GATE;
    for (let i = 0; i < 6; i++) state = registerResult(state, { ...config, enabled: false }, `r${i}`, 1);
    expect(state.lockedOutput).toBeNull();
    expect(isLocked(state, { ...config, enabled: false }, "r5")).toBe(false);
  });

  it("a confirmed share grants a pass, then locking resumes", () => {
    let state = registerResult(registerResult(registerResult(EMPTY_GATE, config, "a", 0), config, "b", 0), config, "c", 0);
    expect(isLocked(state, config, "c")).toBe(true);
    state = unlockResult(state, config, 10);
    expect(isLocked(state, config, "c")).toBe(false);
    expect(registerResult(state, config, "d", 11).lockedOutput).toBeNull();
    const after = 10 + 4 * 3_600_000 + 1;
    state = registerResult(registerResult(registerResult(state, config, "e", after), config, "f", after), config, "g", after);
    expect(state.lockedOutput).toBe("g");
  });

  it("ignores a stored pass when passes are switched off", () => {
    const withPass = { ...EMPTY_GATE, passUntil: 10_000_000 };
    const noPass = { ...config, passHours: 0 };
    let state = withPass;
    for (let i = 0; i < 3; i++) state = registerResult(state, noPass, `r${i}`, 1_000);
    expect(state.lockedOutput).toBe("r2");
  });

  it("survives corrupt storage", () => {
    expect(parseGate("not json")).toEqual(EMPTY_GATE);
  });
});

const prismaMock = vi.hoisted(() => ({
  appSetting: { create: vi.fn(), findUnique: vi.fn() },
  $executeRaw: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

describe("confirmShare", () => {
  const startedAtMs = Date.parse("2026-12-02T12:00:00Z");
  const token = `${startedAtMs}.abcdefghijklmnopqrstuv`;
  const at = (seconds: number) => new Date(startedAtMs + seconds * 1000);
  const row = (extra: Record<string, unknown> = {}) => ({ value: { slug: "a", channel: "pin", ipHash: "h", startedAtMs, ...extra } });

  beforeEach(() => {
    prismaMock.appSetting.findUnique.mockReset();
    prismaMock.$executeRaw.mockReset().mockResolvedValue(1);
  });

  async function confirm(nonce: string, awaySeconds: number, now: Date) {
    const { confirmShare } = await import("@/lib/share-unlock/service");
    return confirmShare({ nonce, awaySeconds, now });
  }

  it("rejects an instant return even if the client claims it was away", async () => {
    prismaMock.appSetting.findUnique.mockResolvedValue(row());
    expect(await confirm(token, 60, at(3))).toBe("TOO_EARLY");
    expect(prismaMock.$executeRaw).not.toHaveBeenCalled();
  });

  it("rejects a client-reported short absence", async () => {
    prismaMock.appSetting.findUnique.mockResolvedValue(row());
    expect(await confirm(token, 2, at(40))).toBe("TOO_EARLY");
  });

  it("confirms after enough time and only once", async () => {
    prismaMock.appSetting.findUnique.mockResolvedValue(row());
    expect(await confirm(token, 20, at(25))).toBe("CONFIRMED");
    prismaMock.$executeRaw.mockResolvedValue(0);
    expect(await confirm(token, 20, at(26))).toBe("ALREADY");
    prismaMock.appSetting.findUnique.mockResolvedValue(row({ confirmedAtMs: startedAtMs + 25_000 }));
    expect(await confirm(token, 20, at(30))).toBe("ALREADY");
  });

  it("expires stale shares and ignores unknown or malformed tokens", async () => {
    prismaMock.appSetting.findUnique.mockResolvedValue(row());
    expect(await confirm(token, 20, at(31 * 60))).toBe("EXPIRED");
    prismaMock.appSetting.findUnique.mockResolvedValue(null);
    expect(await confirm(token, 20, at(30))).toBe("UNKNOWN");
    expect(await confirm("not-a-token", 20, at(30))).toBe("UNKNOWN");
  });
});
