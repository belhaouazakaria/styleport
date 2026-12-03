import { describe, expect, it } from "vitest";

import { reasonCode, waitForIdle } from "@/lib/growth/operations/idle-wait";

describe("waitForIdle", () => {
  it("returns true once the guard clears", async () => {
    let calls = 0;
    let clock = 0;
    const idle = await waitForIdle(async () => ++calls >= 3, {
      timeoutMs: 60_000,
      intervalMs: 1_000,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });
    expect(idle).toBe(true);
    expect(calls).toBe(3);
  });

  it("gives up after the timeout", async () => {
    let clock = 0;
    const idle = await waitForIdle(async () => false, {
      timeoutMs: 5_000,
      intervalMs: 2_000,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });
    expect(idle).toBe(false);
    expect(clock).toBeLessThanOrEqual(5_000);
  });

  it("reports only fixed reason codes", () => {
    expect(reasonCode(new Error("FRESH_GROWTH_NOT_IDLE"))).toBe("FRESH_GROWTH_NOT_IDLE");
    expect(reasonCode(new Error("connect ECONNREFUSED sk-secret"))).toBe("UNEXPECTED_ERROR");
    expect(reasonCode("nope")).toBe("UNEXPECTED_ERROR");
  });
});

describe("new translator report field", () => {
  it("lists live and draft translators with links", async () => {
    const { formatNewTranslatorsField } = await import("@/lib/growth/reporting/new-translators");
    const text = formatNewTranslatorsField([
      { name: "Pirate", live: true, url: "https://saytwist.com/translators/pirate" },
      { name: "Robot", live: false, url: "https://saytwist.com/admin/translators" },
    ]);
    expect(text).toContain("**Pirate** is live");
    expect(text).toContain("draft, review it in admin");
    expect(formatNewTranslatorsField([])).toBe("");
  });
});
