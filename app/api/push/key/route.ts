import { apiError, apiOk } from "@/lib/api-response";

export const dynamic = "force-dynamic";

/** Public VAPID key, read at runtime so it needs no build-time environment. */
export function GET() {
  const key = process.env.VAPID_PUBLIC_KEY?.trim();
  if (!key) return apiError(503, "UPSTREAM_ERROR", "Notifications are not available right now.");
  return apiOk({ key });
}
