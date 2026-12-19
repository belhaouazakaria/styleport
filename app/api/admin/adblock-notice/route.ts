import { apiError, apiOk } from "@/lib/api-response";
import { setAdBlockNoticeEnabled } from "@/lib/adblock-events";
import { adminRouteGuard } from "@/lib/permissions";

export const dynamic = "force-dynamic";

/** Turns the ad blocker notice on or off for every public page. */
export async function PUT(request: Request) {
  const guard = await adminRouteGuard();
  if (guard) return guard;
  const body = (await request.json().catch(() => undefined)) as { enabled?: unknown } | null | undefined;
  if (typeof body?.enabled !== "boolean") {
    return apiError(400, "VALIDATION_ERROR", "enabled must be true or false.");
  }
  await setAdBlockNoticeEnabled(body.enabled);
  return apiOk({ enabled: body.enabled });
}
