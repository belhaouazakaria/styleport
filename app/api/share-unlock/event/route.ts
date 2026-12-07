import { apiError, apiOk } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/rate-limit";
import { recordGateEvent } from "@/lib/share-unlock/service";
import { extractClientIp } from "@/lib/utils";

export const dynamic = "force-dynamic";

/** Counts a locked result being shown, or left without sharing. Slug and kind only. */
export async function POST(request: Request) {
  if (!checkRateLimit(`share-gate-event:${extractClientIp(request)}`, { maxRequests: 30, windowMs: 60_000 }).allowed) {
    return apiError(429, "RATE_LIMITED", "Too many requests.");
  }
  const body = (await request.json().catch(() => undefined)) as { translatorSlug?: unknown; kind?: unknown } | null | undefined;
  const slug = typeof body?.translatorSlug === "string" ? body.translatorSlug : "";
  const kind = body?.kind;
  if (!/^[a-z0-9-]{1,120}$/.test(slug) || (kind !== "shown" && kind !== "skipped")) {
    return apiError(400, "VALIDATION_ERROR", "Invalid event.");
  }
  try {
    if ((await prisma.translator.count({ where: { slug } })) > 0) await recordGateEvent({ slug, kind });
  } catch {
    // Analytics only.
  }
  return apiOk({});
}
