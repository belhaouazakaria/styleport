import { apiError, apiOk } from "@/lib/api-response";
import { isAllowedPushEndpoint } from "@/lib/push/endpoint";
import { deleteSubscription } from "@/lib/push/subscriptions";
import { checkRateLimit } from "@/lib/rate-limit";
import { extractClientIp } from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const limit = checkRateLimit(`push-unsubscribe:${extractClientIp(request)}`, { maxRequests: 10, windowMs: 60_000 });
  if (!limit.allowed) return apiError(429, "RATE_LIMITED", "Too many attempts. Please try again shortly.");

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return apiError(400, "BAD_REQUEST", "Invalid JSON payload.");
  }

  const endpoint = (payload as { endpoint?: unknown } | null)?.endpoint;
  if (!isAllowedPushEndpoint(endpoint)) return apiError(400, "VALIDATION_ERROR", "Invalid push endpoint.");

  try {
    await deleteSubscription(endpoint);
  } catch {
    return apiError(503, "UPSTREAM_ERROR", "Notifications are not available right now.");
  }
  return apiOk({});
}
