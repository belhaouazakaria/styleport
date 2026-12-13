import { z } from "zod";

import { apiError, apiOk } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { adminRouteGuard } from "@/lib/permissions";
import { setListingOverride } from "@/lib/seo/translator-listing";

const schema = z.object({
  translatorIds: z.array(z.string().min(1).max(64)).min(1).max(500),
  /** LISTED pins a translator into navigation, UNLISTED hides it, null returns it to the automatic rule. */
  override: z.enum(["LISTED", "UNLISTED"]).nullable(),
});

export async function POST(request: Request) {
  const guard = await adminRouteGuard();
  if (guard) return guard;

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return apiError(400, "BAD_REQUEST", "Invalid JSON payload.");
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) return apiError(400, "VALIDATION_ERROR", "Choose translators and a linking option.");

  try {
    const found = await prisma.translator.findMany({ where: { id: { in: parsed.data.translatorIds } }, select: { id: true } });
    for (const { id } of found) await setListingOverride(id, parsed.data.override);
    return apiOk({ updated: found.length });
  } catch (error) {
    console.error("[seo-indexing] listing update failed", error);
    return apiError(500, "BAD_REQUEST", "Could not update linking.");
  }
}
