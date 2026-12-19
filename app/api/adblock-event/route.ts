import { apiError, apiOk } from "@/lib/api-response";
import { isAdBlockEventKind, normalizeEventPath, normalizeVisitorId, recordAdBlockEvent } from "@/lib/adblock-events";
import { checkRateLimit } from "@/lib/rate-limit";
import { extractClientIp } from "@/lib/utils";

export const dynamic = "force-dynamic";

/** Records one ad blocker notice event. Stores only the kind, an anonymous visitor id, the site and the page path. */
export async function POST(request: Request) {
  const ip = extractClientIp(request);
  if (!checkRateLimit(`adblock-event:${ip}`, { maxRequests: 20, windowMs: 60_000 }).allowed) {
    return apiError(429, "RATE_LIMITED", "Too many requests.");
  }
  const body = (await request.json().catch(() => undefined)) as { kind?: unknown; visitor?: unknown; path?: unknown } | null | undefined;
  const visitor = normalizeVisitorId(body?.visitor);
  if (!visitor || !isAdBlockEventKind(body?.kind)) {
    return apiError(400, "VALIDATION_ERROR", "Invalid ad blocker event.");
  }
  try {
    await recordAdBlockEvent({
      kind: body.kind,
      visitor,
      path: normalizeEventPath(body?.path),
      host: request.headers.get("x-forwarded-host") || request.headers.get("host"),
    });
  } catch {
    // Stats must never surface errors to visitors.
  }
  return apiOk({});
}
