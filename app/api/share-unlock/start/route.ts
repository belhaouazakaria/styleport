import { apiError, apiOk } from "@/lib/api-response";
import { logWarn } from "@/lib/logger";
import { checkRateLimit } from "@/lib/rate-limit";
import { SHARE_CHANNELS, type ShareChannel } from "@/lib/share-unlock/constants";
import { startShare } from "@/lib/share-unlock/service";
import { extractClientIp, hashIp } from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const ip = extractClientIp(request);
  if (!checkRateLimit(`share-unlock-start:${ip}`, { maxRequests: 12, windowMs: 60_000 }).allowed) {
    return apiError(429, "RATE_LIMITED", "Too many attempts. Please try again shortly.");
  }
  const body = (await request.json().catch(() => undefined)) as { translatorSlug?: unknown; channel?: unknown } | null | undefined;
  if (body === undefined) return apiError(400, "BAD_REQUEST", "Invalid JSON payload.");
  const slug = typeof body?.translatorSlug === "string" ? body.translatorSlug : "";
  const channel = body?.channel as ShareChannel;
  if (!/^[a-z0-9-]{1,120}$/.test(slug) || !SHARE_CHANNELS.includes(channel)) {
    return apiError(400, "VALIDATION_ERROR", "Invalid share request.");
  }
  try {
    const token = await startShare({ translatorSlug: slug, channel, ipHash: hashIp(ip) });
    return apiOk({ token });
  } catch (error) {
    logWarn("share_unlock_start_failed", "Could not record share start.", { error: error instanceof Error ? error.message : "unknown" });
    return apiError(503, "UPSTREAM_ERROR", "Sharing is not available right now.");
  }
}
