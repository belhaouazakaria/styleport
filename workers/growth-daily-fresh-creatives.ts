import { prepareDailySourceCreativeDrafts } from "@/lib/growth/viral/daily-source-drafts";
import { GrowthBudgetBlockedError } from "@/lib/growth/economics/reservations";
import { bindNativeCampaignJob, readFreshCreativeTargets } from "@/lib/growth/viral/native-creative-targets";
import { readFileSync } from "node:fs";
import os from "node:os";
import {
  GrowthAssetGenerationKind,
  GrowthCreativeArchetype,
  GrowthCreativeDestinationKind,
  GrowthJobStatus,
  GrowthJobType,
  GrowthPinCandidateStatus,
} from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { enqueueCreativeGeneration } from "@/lib/growth/creative/candidates";
import { dailyPinConceptRequest } from "@/lib/growth/creative/design-policy";
import { CREATIVE_LAB_VERSION } from "@/lib/growth/creative/constants";
import { dispatchGrowthJob } from "@/lib/growth/handlers";
import { claimGrowthJobs, completeGrowthJob, failGrowthJob, markGrowthJobRunning } from "@/lib/growth/jobs";
import { countBlockingGrowthJobs } from "@/lib/growth/operations/approved-publication-queue";
import { reasonCode, waitForIdle } from "@/lib/growth/operations/idle-wait";
import { planDailyFreshCreatives } from "@/lib/growth/operations/daily-fresh-creative-plan";
import { DEFAULT_DAILY_CADENCE_POLICY } from "@/lib/growth/portfolio/daily-cadence";
import { readDailyRotation } from "@/lib/growth/portfolio/daily-rotation-store";
import { revokeGrowthWorkerActivation } from "@/lib/growth/settings";

const APP = "/home/saytwist/htdocs/saytwist.com";
const NODE = "/home/saytwist/.nvm/versions/node/v24.20.0/bin/node";
const LEASE_MS = 270_000; // Under the watchdog 5-minute maximum; one paid image per lease.
const MIN_DESCRIPTION_LENGTH = 40;

export function assertDailyFreshRuntime(
  env: Record<string, string | undefined>,
  deployedSha: string,
  identity: { username: string; uid: number; cwd: string; node: string },
  now = new Date(),
) {
  const sha = env.EXPECTED_RELEASE || "";
  const day = env.GROWTH_DAILY_FRESH_DAY || "";
  const mode = env.GROWTH_DAILY_FRESH_MODE || "";
  const approval = mode === "SCHEDULED"
    ? "SAYTWIST_DAILY_FRESH_SCHEDULED:" + sha
    : "RUN SAYTWIST DAILY FRESH TRIAL " + sha;
  if (!/^[a-f0-9]{40}$/.test(sha) || sha !== deployedSha ||
      day !== now.toISOString().slice(0, 10) ||
      !["SCHEDULED", "TRIAL"].includes(mode) ||
      env.GROWTH_DAILY_FRESH_ENABLED !== "true" ||
      env.GROWTH_DAILY_FRESH_APPROVAL !== approval ||
      env.NODE_ENV !== "production" ||
      identity.username !== "saytwist" || identity.uid === 0 ||
      identity.cwd !== APP || identity.node !== NODE) throw Error("FRESH_RELEASE_OR_RUNTIME_INVALID");
  if (mode === "SCHEDULED" &&
      !(now.getUTCHours() === 6 && now.getUTCMinutes() >= 45 && now.getUTCMinutes() < 58)) {
    throw Error("FRESH_SCHEDULE_WINDOW_INVALID");
  }
  for (const flag of [
    "GROWTH_WORKER_RUN_ENABLED", "GROWTH_DAILY_REPORT_SCHEDULE_ENABLED",
    "TELEGRAM_REPORTS_ENABLED", "GROWTH_ATTRIBUTION_COLLECTION_ENABLED",
  ]) if (env[flag] !== "false") throw Error("FRESH_OTHER_AUTOMATION_ENABLED");
  // Only a separately scoped, priced GPT Image 2 job is authorized here.
  if (env.GROWTH_AI_IMAGE_ENABLED !== "true" ||
      env.GROWTH_GENZ_AI_IMAGE_ENABLED !== "true" ||
      env.GROWTH_OPENAI_IMAGE_MODEL !== "gpt-image-2" ||
      !/^sk-[A-Za-z0-9_-]{12,}$/.test(env.GROWTH_OPENAI_API_KEY || "") ||
      !/^proj_[A-Za-z0-9_-]{3,128}$/.test(env.GROWTH_OPENAI_PROJECT_ID || "") ||
      env.GROWTH_ROLLOUT_MODE !== "OFF" ||
      env.APP_BASE_URL !== "https://saytwist.com") throw Error("FRESH_AI_SCOPE_INVALID");
  const db = new URL(env.DATABASE_URL || "");
  if (!["postgres:", "postgresql:"].includes(db.protocol) ||
      db.hostname !== "127.0.0.1" || db.port !== "5433" ||
      decodeURIComponent(db.pathname.slice(1)) !== "saytwist" ||
      db.searchParams.has("host") || !db.username) throw Error("FRESH_DB_INVALID");
  return { sha, day, mode };
}

async function isGrowthIdle(excludeJobId?: string) {
  const [settings, blockers] = await Promise.all([
    prisma.growthSettings.findUnique({ where: { id: "global" },
      select: { enabled: true, attributionEnabled: true,
        workerActivationExpiresAt: true } }),
    countBlockingGrowthJobs(prisma, excludeJobId ? [excludeJobId] : []),
  ]);
  return Boolean(settings) && !settings!.enabled && !settings!.attributionEnabled &&
    settings!.workerActivationExpiresAt === null && blockers === 0;
}

/** Waits briefly for hourly analytics jobs to finish instead of failing the day's creation. */
async function requireIdle(excludeJobId?: string) {
  if (!(await waitForIdle(() => isGrowthIdle(excludeJobId)))) throw Error("FRESH_GROWTH_NOT_IDLE");
}

/** Takes the single worker lease, retrying if another short job grabbed it first. */
async function admitLease(deadline: Date, excludeJobId?: string) {
  const admitted = await waitForIdle(async () => {
    if (!(await isGrowthIdle(excludeJobId))) return false;
    const result = await prisma.growthSettings.updateMany({
      where: { id: "global", enabled: false, attributionEnabled: false,
        workerActivationExpiresAt: null },
      data: { enabled: true, workerActivationExpiresAt: deadline,
        configVersion: { increment: 1 } },
    });
    return result.count === 1;
  });
  if (!admitted) throw Error("FRESH_LEASE_RACE");
}

async function buildBatch(day: string, now = new Date()) {
  await requireIdle();
  const dayStart = new Date(day + "T00:00:00Z");
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const rotation = await readDailyRotation(dayStart);
  if (!rotation.accountId) throw Error("FRESH_ACCOUNT_NOT_QUALIFIED");
  const [policy, already, recentEvidence, available] = await Promise.all([
    prisma.growthDailyCadencePreference.findUnique({
      where: { id: "global" },
      select: { pinMode: true, pinMinimum: true,
        pinMaximum: true, pinFixed: true, newTranslatorPins: true,
        existingTranslatorPins: true, anythingTranslatePins: true },
    }),
    prisma.growthPinCandidate.count({ where: {
      createdAt: { gte: dayStart, lt: dayEnd },
      accountId: rotation.accountId,
    } }),
    prisma.growthOpportunityAnalysisRun.findFirst({
      where: {
        completedAt: { gte: new Date(now.getTime() - 48 * 60 * 60_000) },
        evidenceQuality: "KNOWN", opportunitiesProduced: { gt: 0 },
      },
      select: { id: true },
      orderBy: { completedAt: "desc" },
    }),
    readFreshCreativeTargets(process.env.GROWTH_V2_INTELLIGENCE_ENABLED === "true"),
  ]);
  // The full-image renderer uses TranslatorEditorialExample, not TranslatorExample.
  // Its first saved before/after pair must be meaningful before spending anything.
  const qualified = available.filter(target =>
    target.shortDescription.trim().length >= MIN_DESCRIPTION_LENGTH &&
    (rotation.publicationRole === "SAYTWIST" ||
      ((target.editorialExamples[0]?.originalText.trim().length ?? 0) >= 8 &&
      (target.editorialExamples[0]?.transformedText.trim().length ?? 0) >= 8)));
  const newToday = await prisma.translator.findMany({
    where: { id: { in: qualified.map(target => target.id) }, createdAt: { gte: dayStart, lt: dayEnd } },
    select: { id: true },
  });
  const newTodayIds = new Set(newToday.map(row => row.id));
  qualified.sort((a, b) => Number(newTodayIds.has(b.id)) - Number(newTodayIds.has(a.id)));
  const parsedPolicy = policy
    ? { mode: policy.pinMode, minimum: policy.pinMinimum,
      maximum: policy.pinMaximum, fixed: policy.pinFixed }
    : DEFAULT_DAILY_CADENCE_POLICY.pinCreatives;
  const planned = planDailyFreshCreatives({
    policy: parsedPolicy as typeof DEFAULT_DAILY_CADENCE_POLICY.pinCreatives,
    alreadyCreatedToday: already,
    eligibleDistinctTargets: qualified.length,
    verifiedRecentOpportunityEvidence: Boolean(recentEvidence),
    rotatingOwnedTarget: rotation.original,
  });
  const desiredNative = rotation.original;
  const newTargets = qualified.filter(target => newTodayIds.has(target.id));
  const existingTargets = qualified.filter(target => !newTodayIds.has(target.id));
  const newSelected = newTargets.slice(0, policy?.newTranslatorPins ?? 1);
  // A new Translator is created unpublished, so it cannot be pinned until it
  // is approved. When the "new" slot has no published candidate, fill it with
  // another existing Translator so the day's native target is still met.
  const existingSlots = Math.max(policy?.existingTranslatorPins ?? 2, desiredNative - newSelected.length);
  const selected = [
    ...newSelected,
    ...existingTargets.slice(0, existingSlots),
  ].slice(0, Math.min(desiredNative, planned.additional));
  return { planned, targets: selected, accountId: rotation.accountId,
    targetNativePins: desiredNative, targetSourcePins: rotation.source };
}

async function createOne(target: { id: string; slug: string; conversionId?: string }, day: string, accountId: string) {
  await requireIdle();
  const request = {
    targetKind: GrowthCreativeDestinationKind.TRANSLATOR,
    targetId: target.id,
    ...dailyPinConceptRequest(),
    useAiExample: false, // Reuse verified saved before/after copy. Image is fully AI-generated.
    accountId,
    creativeModelVersion: CREATIVE_LAB_VERSION,
  };
  const queued = await enqueueCreativeGeneration(request, {
    useAccountDefaultStyle: true,
    runAfter: new Date(Date.now() - 1000),
    idempotencyScope: target.conversionId ? "native-conversion:" + target.conversionId : "daily-ai-fresh-v2:" + day + ":" + target.slug,
  });
  if (!queued.created || queued.job.status !== GrowthJobStatus.PENDING ||
      queued.job.type !== GrowthJobType.CREATIVE_LAB_GENERATE) {
    throw Error("FRESH_JOB_NOT_UNIQUE");
  }
  const jobId = queued.job.id;
  if (target.conversionId && !(await bindNativeCampaignJob(target.conversionId, target.id, jobId))) {
    throw Error("FRESH_CONVERSION_CHANGED");
  }
  const updated = await prisma.growthJob.updateMany({
    where: { id: jobId, status: GrowthJobStatus.PENDING,
      type: GrowthJobType.CREATIVE_LAB_GENERATE },
    data: { maxAttempts: 1 },
  });
  if (updated.count !== 1) throw Error("FRESH_JOB_ADMISSION_CHANGED");
  await requireIdle(jobId);
  const deadline = new Date(Date.now() + LEASE_MS);
  let leased = false;
  try {
    await admitLease(deadline, jobId);
    leased = true;
    const workerId = "growth-fresh-v1:" + jobId;
    const jobs = await claimGrowthJobs({
      workerId, jobId, limit: 1,
      allowedTypes: [GrowthJobType.CREATIVE_LAB_GENERATE],
    });
    if (jobs.length !== 1 || jobs[0].id !== jobId ||
        jobs[0].attemptCount !== 1 ||
        jobs[0].type !== GrowthJobType.CREATIVE_LAB_GENERATE) {
      throw Error("FRESH_EXACT_JOB_CLAIM_FAILED");
    }
    const job = jobs[0];
    await markGrowthJobRunning(job, workerId);
    try {
      const summary = await dispatchGrowthJob(job);
      await completeGrowthJob(job, workerId, summary);
    } catch (error) {
      await failGrowthJob(job, workerId, error);
      if (error instanceof GrowthBudgetBlockedError) throw error;
      throw Error("FRESH_GENERATION_FAILED");
    }
  } finally {
    if (leased) await revokeGrowthWorkerActivation(deadline);
  }
  await requireIdle();
  const candidate = await prisma.growthPinCandidate.findUnique({
    where: { generationJobId: jobId },
    select: {
      status: true, translatorId: true,
      asset: { select: {
        generationKind: true, width: true, height: true, mimeType: true,
        aiProvider: true, aiModel: true,
      } },
    },
  });
  if (!candidate || candidate.status !== GrowthPinCandidateStatus.READY ||
      candidate.translatorId !== target.id ||
      candidate.asset.generationKind !== GrowthAssetGenerationKind.AI ||
      candidate.asset.aiProvider !== "OPENAI" ||
      candidate.asset.aiModel !== "gpt-image-2" ||
      candidate.asset.mimeType !== "image/png" ||
      candidate.asset.width !== 1000 || candidate.asset.height !== 1500) {
    throw Error("FRESH_CREATED_NOT_APPROVABLE");
  }
}

export function selectDailyFreshTargetsForMode<T>(targets: T[], mode: string): T[] {
  if (mode === "TRIAL") return targets.slice(0, 1);
  if (mode === "SCHEDULED") return targets;
  throw Error("FRESH_MODE_INVALID");
}

async function createOneSource() {
  await requireIdle();
  const deadline = new Date(Date.now() + LEASE_MS);
  await admitLease(deadline);
  try {
    return await prepareDailySourceCreativeDrafts(new Date(), true);
  } finally {
    await revokeGrowthWorkerActivation(deadline);
  }
}

export function isFreshCapacityLimit(error: unknown) {
  return error instanceof GrowthBudgetBlockedError &&
    ["IMAGE_DAILY_LIMIT", "DAILY_LIMIT", "MONTHLY_LIMIT"].includes(error.reason);
}

export async function executeDailyFreshCreativeCycle(day: string, mode: string) {
  const { planned, targets, accountId, targetNativePins, targetSourcePins } = await buildBatch(day);
  const selectedTargets = selectDailyFreshTargetsForMode(targets, mode);
  let created = 0;
  let nativeCreated = 0;
  try {
    for (const target of selectedTargets) {
      await createOne(target, day, accountId);
      created++;
      nativeCreated++;
    }
    // Trial retains its one-image authorization. Scheduled preparation shares
    // the SAME financial/image ledger across native and credited source art.
    if (mode === "SCHEDULED" && planned.status !== "PAUSED") {
      for (let i = 0; i < targetSourcePins && created < targetNativePins + targetSourcePins; i++) {
        const result = await createOneSource();
        if (!result.created) break;
        created += result.created;
      }
    }
  } catch (error) {
    await requireIdle();
    if (!isFreshCapacityLimit(error)) throw error;
    return { status: created ? "PASSED" as const : "PAUSED" as const, created,
      nativeCreated, sourceCreated: Math.max(0, created - nativeCreated),
      nativeTarget: targetNativePins, sourceTarget: targetSourcePins,
      quotaStatus: "GAP_REQUIRES_REVIEW" as const,
      aiCalls: created, pinsPublished: 0 };
  }
  await requireIdle();
  return { status: created ? "PASSED" as const : planned.status === "READY" ? "NO_QUALIFIED_TARGET" as const : planned.status,
    created, nativeCreated, sourceCreated: Math.max(0, created - nativeCreated),
    nativeTarget: targetNativePins, sourceTarget: targetSourcePins,
    quotaStatus: created >= targetNativePins + targetSourcePins ? "FILLED" as const : "GAP_REQUIRES_REVIEW" as const,
    aiCalls: created, pinsPublished: 0 };
}

async function main() {
  let stage = "RUNTIME";
  try {
    const { day, mode } = assertDailyFreshRuntime(
      process.env,
      readFileSync(APP + "/.deployed-release", "utf8").trim(),
      { username: os.userInfo().username,
        uid: process.getuid?.() ?? -1, cwd: process.cwd(),
        node: process.execPath },
    );
    stage = "GENERATE";
    const result = await executeDailyFreshCreativeCycle(day, mode);
    console.log("GROWTH_DAILY_FRESH=" + result.status);
    console.log("GROWTH_DAILY_FRESH_CREATED=" + result.created);
    console.log("GROWTH_DAILY_FRESH_NATIVE_CREATED=" + result.nativeCreated);
    console.log("GROWTH_DAILY_FRESH_SOURCE_CREATED=" + result.sourceCreated);
    console.log("GROWTH_DAILY_FRESH_NATIVE_TARGET=" + result.nativeTarget);
    console.log("GROWTH_DAILY_FRESH_SOURCE_TARGET=" + result.sourceTarget);
    console.log("GROWTH_DAILY_FRESH_QUOTA=" + result.quotaStatus);
    console.log("GROWTH_DAILY_FRESH_AI_CALLS=" + result.aiCalls);
    console.log("GROWTH_DAILY_FRESH_PINS_PUBLISHED=" + result.pinsPublished);
    console.log("GROWTH_DAILY_FRESH_GROWTH=OFF");
  } catch (error) {
    console.error("GROWTH_DAILY_FRESH=BLOCKED");
    console.error("GROWTH_DAILY_FRESH_STAGE=" + stage);
    console.error("GROWTH_DAILY_FRESH_REASON=" + reasonCode(error));
    // Diagnostic only: a short, secret-scrubbed message so UNEXPECTED_ERROR is explainable.
    const detail = (error instanceof Error ? error.name + ": " + error.message : "non-error").replace(/(sk-|Bearer\s+)[A-Za-z0-9._-]+/g, "$1***").replace(/\s+/g, " ").slice(0, 200);
    console.error("GROWTH_DAILY_FRESH_DETAIL=" + detail);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect().catch(() => { process.exitCode = 1; });
  }
}
if (process.env.GROWTH_DAILY_FRESH_ENTRYPOINT === "true") void main();
