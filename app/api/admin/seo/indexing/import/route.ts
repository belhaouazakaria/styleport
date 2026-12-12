import { z } from "zod";

import { auth } from "@/auth";
import { apiError, apiOk } from "@/lib/api-response";
import { adminRouteGuard } from "@/lib/permissions";
import { KeywordPlannerParseError } from "@/lib/seo/keyword-planner";
import { importKeywordPlannerVolumes } from "@/lib/seo/search-indexing-admin";

const schema = z.object({
  text: z.string().min(1).max(2_000_000),
  apply: z.boolean().default(false),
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
  if (!parsed.success) return apiError(400, "VALIDATION_ERROR", "Upload a Keyword Planner export.");

  const session = await auth();
  try {
    const result = await importKeywordPlannerVolumes({ ...parsed.data, by: session?.user?.email ?? null });
    return apiOk({ result });
  } catch (error) {
    if (error instanceof KeywordPlannerParseError) return apiError(400, "VALIDATION_ERROR", error.message);
    console.error("[seo-indexing] import failed", error);
    return apiError(500, "BAD_REQUEST", "Could not import the file.");
  }
}
