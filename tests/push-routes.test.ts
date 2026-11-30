import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  saveSubscription: vi.fn(),
  deleteSubscription: vi.fn(),
}));
vi.mock("@/lib/push/subscriptions", () => ({
  saveSubscription: mocks.saveSubscription,
  deleteSubscription: mocks.deleteSubscription,
  detectPlatform: () => "ANDROID",
}));

import { GET as getKey } from "@/app/api/push/key/route";
import { POST as subscribe } from "@/app/api/push/subscribe/route";
import { POST as unsubscribe } from "@/app/api/push/unsubscribe/route";

const P256 = "B" + "A".repeat(86);
const AUTH = "a".repeat(22);
const endpoint = "https://fcm.googleapis.com/fcm/send/abc";

function post(body: unknown, ip: string) {
  return new Request("https://saytwist.com/api/push/x", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip, host: "saytwist.com" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("push routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.saveSubscription.mockResolvedValue(undefined);
    mocks.deleteSubscription.mockResolvedValue(undefined);
  });

  it("stores a valid subscription", async () => {
    const response = await subscribe(post({ subscription: { endpoint, keys: { p256dh: P256, auth: AUTH } } }, "10.0.0.1"));
    expect(response.status).toBe(200);
    expect(mocks.saveSubscription).toHaveBeenCalledWith(expect.objectContaining({ endpoint, host: "saytwist.com", platform: "ANDROID" }));
  });

  it("rejects subscriptions to non-push hosts and bad json", async () => {
    const evil = await subscribe(post({ subscription: { endpoint: "https://evil.example.com/x", keys: { p256dh: P256, auth: AUTH } } }, "10.0.0.2"));
    expect(evil.status).toBe(400);
    const junk = await subscribe(post("{nope", "10.0.0.3"));
    expect(junk.status).toBe(400);
    expect(mocks.saveSubscription).not.toHaveBeenCalled();
  });

  it("reports a storage failure as unavailable instead of crashing", async () => {
    mocks.saveSubscription.mockRejectedValueOnce(new Error("db down"));
    const response = await subscribe(post({ subscription: { endpoint, keys: { p256dh: P256, auth: AUTH } } }, "10.0.0.4"));
    expect(response.status).toBe(503);
  });

  it("rate limits repeated subscribe attempts", async () => {
    let last = 200;
    for (let i = 0; i < 12; i += 1) {
      last = (await subscribe(post({ subscription: { endpoint, keys: { p256dh: P256, auth: AUTH } } }, "10.0.0.9"))).status;
    }
    expect(last).toBe(429);
  });

  it("unsubscribes only allowed endpoints", async () => {
    expect((await unsubscribe(post({ endpoint }, "10.0.0.5"))).status).toBe(200);
    expect(mocks.deleteSubscription).toHaveBeenCalledWith(endpoint);
    expect((await unsubscribe(post({ endpoint: "https://evil.example.com" }, "10.0.0.6"))).status).toBe(400);
  });

  it("serves the public key only when configured", async () => {
    delete process.env.VAPID_PUBLIC_KEY;
    expect((await getKey()).status).toBe(503);
    process.env.VAPID_PUBLIC_KEY = "public-key";
    const response = await getKey();
    expect(response.status).toBe(200);
    expect((await response.json()).key).toBe("public-key");
    delete process.env.VAPID_PUBLIC_KEY;
  });
});
