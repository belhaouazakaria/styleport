import { z } from "zod";

import { auth } from "@/auth";
import { apiError, apiOk } from "@/lib/api-response";
import { adminRouteGuard } from "@/lib/permissions";
import { applySearchIndexingDecision } from "@/lib/seo/search-indexing-admin";

const schema = z.object({
  translatorIds: z.array(z.string().min(1).max(64)).min(1).max(500),
  action: z.enum(["index", "keep_noindex", "revert_noindex"]),
  confirmOverCap: z.boolean().optional(),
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
  if (!parsed.success) return apiError(400, "VALIDATION_ERROR", "Choose translators and an action.");

  const session = await auth();
  try {
    const result = await applySearchIndexingDecision({ ...parsed.data, by: session?.user?.email ?? null });
    return apiOk({ result });
  } catch (error) {
    console.error("[seo-indexing] decision failed", error);
    return apiError(500, "BAD_REQUEST", "Could not save the indexing decision.");
  }
}
