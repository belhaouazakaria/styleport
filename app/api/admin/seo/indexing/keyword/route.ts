import { z } from "zod";

import { auth } from "@/auth";
import { apiError, apiOk } from "@/lib/api-response";
import { adminRouteGuard } from "@/lib/permissions";
import { updateSearchIndexingKeyword } from "@/lib/seo/search-indexing-admin";

const schema = z.object({
  translatorId: z.string().min(1).max(64),
  targetKeyword: z.string().max(120).nullable().optional(),
  keywordVolume: z.string().max(40).nullable().optional(),
});

export async function PATCH(request: Request) {
  const guard = await adminRouteGuard();
  if (guard) return guard;

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return apiError(400, "BAD_REQUEST", "Invalid JSON payload.");
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) return apiError(400, "VALIDATION_ERROR", "Provide a translator and a keyword or volume.");

  const session = await auth();
  try {
    const record = await updateSearchIndexingKeyword({ ...parsed.data, by: session?.user?.email ?? null });
    if (!record) return apiError(404, "NOT_FOUND", "Translator not found.");
    return apiOk({ record });
  } catch (error) {
    console.error("[seo-indexing] keyword update failed", error);
    return apiError(500, "BAD_REQUEST", "Could not save the keyword.");
  }
}
