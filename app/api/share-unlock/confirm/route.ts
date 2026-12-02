import { apiError, apiOk } from "@/lib/api-response";
import { logWarn } from "@/lib/logger";
import { checkRateLimit } from "@/lib/rate-limit";
import { confirmShare } from "@/lib/share-unlock/service";
import { extractClientIp } from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!checkRateLimit(`share-unlock-confirm:${extractClientIp(request)}`, { maxRequests: 20, windowMs: 60_000 }).allowed) {
    return apiError(429, "RATE_LIMITED", "Too many attempts. Please try again shortly.");
  }
  const body = (await request.json().catch(() => undefined)) as { token?: unknown; awaySeconds?: unknown } | null | undefined;
  if (body === undefined) return apiError(400, "BAD_REQUEST", "Invalid JSON payload.");
  const token = typeof body?.token === "string" ? body.token : "";
  const away = typeof body?.awaySeconds === "number" && Number.isFinite(body.awaySeconds) ? body.awaySeconds : -1;
  if (!/^\d{10,14}\.[A-Za-z0-9_-]{16,40}$/.test(token) || away < 0) {
    return apiError(400, "VALIDATION_ERROR", "Invalid share confirmation.");
  }
  try {
    const outcome = await confirmShare({ nonce: token, awaySeconds: away });
    return apiOk({ outcome, unlocked: outcome === "CONFIRMED" || outcome === "ALREADY" });
  } catch (error) {
    logWarn("share_unlock_confirm_failed", "Could not confirm share.", { error: error instanceof Error ? error.message : "unknown" });
    return apiError(503, "UPSTREAM_ERROR", "Sharing is not available right now.");
  }
}
