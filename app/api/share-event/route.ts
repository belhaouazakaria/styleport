import { apiError, apiOk } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/rate-limit";
import { isShareMethod, recordShareEvent } from "@/lib/share-events";
import { extractClientIp } from "@/lib/utils";

export const dynamic = "force-dynamic";

/** Records one share. Stores only the translator slug and the channel. */
export async function POST(request: Request) {
  const ip = extractClientIp(request);
  if (!checkRateLimit(`share-event:${ip}`, { maxRequests: 20, windowMs: 60_000 }).allowed) {
    return apiError(429, "RATE_LIMITED", "Too many requests.");
  }
  const body = (await request.json().catch(() => undefined)) as { translatorSlug?: unknown; method?: unknown } | null | undefined;
  const slug = typeof body?.translatorSlug === "string" ? body.translatorSlug : "";
  if (!/^[a-z0-9-]{1,120}$/.test(slug) || !isShareMethod(body?.method)) {
    return apiError(400, "VALIDATION_ERROR", "Invalid share event.");
  }
  try {
    // Ignore made-up slugs so the stats only ever contain real translators.
    if ((await prisma.translator.count({ where: { slug } })) > 0) await recordShareEvent({ slug, method: body.method, host: request.headers.get("x-forwarded-host") || request.headers.get("host") });
    return apiOk({});
  } catch {
    return apiOk({});
  }
}
