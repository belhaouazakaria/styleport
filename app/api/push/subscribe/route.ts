import { apiError, apiOk } from "@/lib/api-response";
import { logWarn } from "@/lib/logger";
import { parsePushSubscription } from "@/lib/push/endpoint";
import { detectPlatform, saveSubscription } from "@/lib/push/subscriptions";
import { checkRateLimit } from "@/lib/rate-limit";
import { extractClientIp } from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const limit = checkRateLimit(`push-subscribe:${extractClientIp(request)}`, { maxRequests: 10, windowMs: 60_000 });
  if (!limit.allowed) return apiError(429, "RATE_LIMITED", "Too many attempts. Please try again shortly.");

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return apiError(400, "BAD_REQUEST", "Invalid JSON payload.");
  }

  const subscription = parsePushSubscription((payload as { subscription?: unknown } | null)?.subscription);
  if (!subscription) return apiError(400, "VALIDATION_ERROR", "Invalid push subscription.");

  try {
    await saveSubscription({
      ...subscription,
      host: request.headers.get("host") || "",
      platform: detectPlatform(request.headers.get("user-agent")),
    });
  } catch (error) {
    logWarn("push_subscribe_failed", "Could not store push subscription.", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return apiError(503, "UPSTREAM_ERROR", "Notifications are not available right now.");
  }
  return apiOk({});
}
