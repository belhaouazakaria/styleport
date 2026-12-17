import { describe, expect, it } from "vitest";
import { maintenanceQuotaWaitMs } from "@/lib/growth/pinterest/analytics";

describe("quota-aware batched Pin analytics", () => {
  const meta = (remaining: string | null, reset: string | null) => ({ limit: "60", remaining, reset });
  it("waits for the window to reset before the quota drains to the transport cooldown", () => {
    expect(maintenanceQuotaWaitMs(true, meta("15", "24"))).toBe(25_000);
    expect(maintenanceQuotaWaitMs(true, meta("6", "59"))).toBe(60_000);
  });
  it("does nothing with a healthy quota, unusable metadata or a single read", () => {
    expect(maintenanceQuotaWaitMs(true, meta("40", "24"))).toBeNull();
    expect(maintenanceQuotaWaitMs(true, meta(null, null))).toBeNull();
    expect(maintenanceQuotaWaitMs(true, meta("5", "86400"))).toBeNull();
    expect(maintenanceQuotaWaitMs(false, meta("2", "10"))).toBeNull();
  });
});
