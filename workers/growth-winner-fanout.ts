import { GrowthCreativeDestinationKind, GrowthJobType } from "@prisma/client";
import { dailyPinConceptRequest } from "@/lib/growth/creative/design-policy";
import { enqueueCreativeGeneration } from "@/lib/growth/creative/candidates";
import { CREATIVE_LAB_VERSION } from "@/lib/growth/creative/constants";
import { assertViralPortfolioApproval } from "@/lib/growth/viral/portfolio-admission";
import { recommendPublicationTiming } from "@/lib/growth/publishing/service";
import { listFanoutRows, runWinnerFanout, type FanoutDeps } from "@/lib/growth/winners/fanout";
import { runScopedContentJob } from "@/workers/growth-autonomous-content";
import { prisma } from "@/lib/prisma";

/** Drafts one account's winner Pin through the existing Creative Lab (per-account style, Gen-Z Editorial under the design
 * policy). Only wired when GROWTH_WINNER_FANOUT_IMAGES=true, because it needs AI image generation to be enabled. */
export async function generateFanoutPin(p: { accountId: string; translatorId: string }) {
  const scope = "winner-fanout:" + p.translatorId + ":" + p.accountId;
  const queued = await enqueueCreativeGeneration({
    targetKind: GrowthCreativeDestinationKind.TRANSLATOR, targetId: p.translatorId, ...dailyPinConceptRequest(),
    useAiExample: false, accountId: p.accountId, creativeModelVersion: CREATIVE_LAB_VERSION,
  }, { useAccountDefaultStyle: true, runAfter: new Date(Date.now() - 1000), idempotencyScope: scope });
  const jobId = queued.job.id;
  if (queued.created) {
    await runScopedContentJob({ type: GrowthJobType.CREATIVE_LAB_GENERATE, key: scope, existingJobId: jobId });
  }
  const candidate = await prisma.growthPinCandidate.findUnique({ where: { generationJobId: jobId }, select: { id: true, status: true } });
  return { candidateId: candidate?.status === "READY" ? candidate.id : null };
}

/** Same rotation and quota check the approval step applies, run read-only so a booked place can really be approved. */
export async function slotAvailable(accountId: string, slot: Date, bookedThatDay: number) {
  if (bookedThatDay >= 1) return false;
  try { await prisma.$transaction(tx => assertViralPortfolioApproval(tx, "SAYTWIST", slot, accountId)); return true; } catch { return false; }
}

export function fanoutDeps(notify: (m: string) => Promise<boolean>, generate = process.env.GROWTH_WINNER_FANOUT_IMAGES === "true"): FanoutDeps {
  return { recommendTiming: (a, k, n, r) => recommendPublicationTiming(a, k, n, r), slotAvailable, notify, ...(generate ? { generate: generateFanoutPin } : {}) };
}

/** Booked places whose Pin was not drafted yet (or whose slot passed) are retried every run, never duplicated. */
export async function retryOpenFanouts(deps: FanoutDeps) {
  const open = new Map<string, { id: string; slug: string; name: string }>();
  for (const row of await listFanoutRows()) {
    if (row.status !== "CANDIDATE_READY") open.set(row.translatorId, { id: row.translatorId, slug: row.translatorSlug, name: row.translatorName });
  }
  for (const translator of open.values()) await runWinnerFanout(translator, deps);
}

