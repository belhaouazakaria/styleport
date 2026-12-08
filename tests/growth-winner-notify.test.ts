// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { queueWinnerSwapDiscordNotice } from "@/lib/growth/winners/notify";

describe("winner swap Discord notice", () => {
  it("queues one outbox row, deduped by message, with mentions disabled", async () => {
    const upsert = vi.fn(async () => ({}));
    const db = { growthNotification: { upsert } } as never;
    const a = await queueWinnerSwapDiscordNotice('Winner "Rich Girl" reached 2794 impressions', db);
    const b = await queueWinnerSwapDiscordNotice('Winner "Rich Girl" reached 2794 impressions', db);
    expect(a).toBe(b);
    expect(a).toMatch(/^winner-swap:[0-9a-f]{40}$/);
    const call = (upsert.mock.calls[0] as unknown as [{ create: { payload: { content: string; allowed_mentions: unknown } }; update: unknown }])[0];
    expect(call.create.payload.content).toContain("Rich Girl");
    expect(call.create.payload.allowed_mentions).toEqual({ parse: [] });
    expect(call.update).toEqual({});
  });
  it("ignores empty messages and truncates long ones under the Discord limit", async () => {
    const upsert = vi.fn(async () => ({}));
    const db = { growthNotification: { upsert } } as never;
    expect(await queueWinnerSwapDiscordNotice("   ", db)).toBeNull();
    await queueWinnerSwapDiscordNotice("x".repeat(5000), db);
    const call = (upsert.mock.calls[0] as unknown as [{ create: { payload: { content: string } } }])[0];
    expect(call.create.payload.content.length).toBeLessThan(2000);
  });
});
