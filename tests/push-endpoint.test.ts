import { describe, expect, it } from "vitest";

import { isAllowedPushEndpoint, parsePushSubscription } from "@/lib/push/endpoint";

const P256 = "B" + "A".repeat(86);
const AUTH = "a".repeat(22);

describe("push endpoint validation", () => {
  it("accepts the real push services and rejects everything else", () => {
    for (const ok of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/QAbc",
      "https://wns2-par02p.notify.windows.com/w/?token=abc",
    ]) expect(isAllowedPushEndpoint(ok)).toBe(true);

    for (const bad of [
      "http://fcm.googleapis.com/x",
      "https://evil.example.com/x",
      "https://fcm.googleapis.com.evil.com/x",
      "https://user:pw@fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "https://127.0.0.1/x",
      "javascript:alert(1)",
      "not a url",
      42,
      null,
    ]) expect(isAllowedPushEndpoint(bad)).toBe(false);
  });

  it("parses a well-formed subscription and rejects bad keys", () => {
    const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
    expect(parsePushSubscription({ endpoint, keys: { p256dh: P256, auth: AUTH } })).toEqual({ endpoint, p256dh: P256, auth: AUTH });
    expect(parsePushSubscription({ endpoint, keys: { p256dh: "short", auth: AUTH } })).toBeNull();
    expect(parsePushSubscription({ endpoint, keys: { p256dh: P256, auth: "bad key!" } })).toBeNull();
    expect(parsePushSubscription({ endpoint: "https://evil.example.com", keys: { p256dh: P256, auth: AUTH } })).toBeNull();
    expect(parsePushSubscription(null)).toBeNull();
  });
});
