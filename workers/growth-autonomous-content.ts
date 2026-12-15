import { readFileSync } from "node:fs";
import { isWinnerDecisionEvidence } from "@/lib/growth/economics/content-quotas";
import os from "node:os";
import {
  GrowthActivityActorKind, GrowthDecisionStatus, GrowthJobStatus,
  GrowthJobType, GrowthOpportunityDestinationKind,
  GrowthOpportunityEvidenceQuality, GrowthOpportunityStatus, Prisma,
} from "@prisma/client";

import { recordGrowthActivity } from "@/lib/growth/activity";
import { countBlockingGrowthJobs } from "@/lib/growth/operations/approved-publication-queue";
import { IDEA_AUTOPILOT_VERSION } from "@/lib/growth/ideas/constants";
import { OPPORTUNITY_INTELLIGENCE_VERSION } from "@/lib/growth/opportunity/constants";
import { revokeGrowthWorkerActivation } from "@/lib/growth/settings";
import { getGrowthCadencePolicy } from "@/lib/growth/portfolio/cadence-settings";
import { decideDailyChannelCadence } from "@/lib/growth/portfolio/daily-cadence";
import {
  TRANSLATOR_AUTOPILOT_VERSION,
  TRANSLATOR_DEDUPE_VERSION,
  TRANSLATOR_QUALITY_VERSION,
} from "@/lib/growth/translator/constants";
import { runGrowthWorker } from "@/lib/growth/worker";
import { prisma } from "@/lib/prisma";
import { buildPerformanceIdea, loadTranslatorPerformance } from "@/lib/growth/translator/performance-idea";

const APP = "/home/saytwist/htdocs/saytwist.com";
const NODE = "/home/saytwist/.nvm/versions/node/v24.20.0/bin/node";
const LEASE_MS = 240_000;
const ROLLOUT = {
  GROWTH_WORKER_RUN_ENABLED: "true", GROWTH_ROLLOUT_MODE: "PREPARE",
  GROWTH_AUTONOMOUS_CONTENT_SCOPE: "true",
};

export function assertAutonomousContentRuntime(
  env: Record<string, string | undefined>, deployedSha: string,
  identity: { username: string; uid: number; cwd: string; node: string },
  now = new Date(),
) {
  const sha = env.EXPECTED_RELEASE || "";
  const day = env.GROWTH_AUTONOMOUS_CONTENT_DATE || "";
  if (!/^[a-f0-9]{40}$/.test(sha) || sha !== deployedSha ||
      env.NODE_ENV !== "production" ||
      env.GROWTH_AUTONOMOUS_CONTENT_ENABLED !== "true" ||
      env.GROWTH_AUTONOMOUS_CONTENT_APPROVAL !== "SAYTWIST_CONTENT_PREPARATION:" + sha ||
      day !== now.toISOString().slice(0, 10) ||
      !(now.getUTCHours() === 6 && now.getUTCMinutes() < 20)) throw Error("RELEASE_OR_APPROVAL_INVALID");
  if (identity.username !== "saytwist" || identity.uid === 0 ||
      identity.cwd !== APP || identity.node !== NODE) throw Error("IDENTITY_INVALID");
  for (const flag of ["GROWTH_WORKER_RUN_ENABLED",
    "GROWTH_DAILY_REPORT_SCHEDULE_ENABLED", "TELEGRAM_REPORTS_ENABLED",
    "GROWTH_ATTRIBUTION_COLLECTION_ENABLED"]) {
    if (env[flag] === "true") throw Error("CONFLICTING_AUTOMATION");
  }
  if (["OBSERVE", "RECOMMEND", "PREPARE", "APPROVED_PUBLISH"].includes(
    env.GROWTH_ROLLOUT_MODE || "")) throw Error("ROLLOUT_NOT_OFF");
  let db: URL;
  try { db = new URL(env.DATABASE_URL || ""); } catch { throw Error("DB_INVALID"); }
  if (!["postgres:", "postgresql:"].includes(db.protocol) ||
      db.hostname !== "127.0.0.1" || db.port !== "5433" ||
      decodeURIComponent(db.pathname.slice(1)) !== "saytwist" ||
      db.searchParams.has("host") || !db.username) throw Error("DB_INVALID");
  return { sha, day };
}

export function planContentOpportunities(rows: Array<{
  id: string; score: number; confidence: number;
  targetDestinationKind: GrowthOpportunityDestinationKind | null;
}>, limits: { translator: number; idea: number } = { translator: 1, idea: 1 }) {
  if (![limits.translator, limits.idea].every(n =>
      Number.isSafeInteger(n) && n >= 0 && n <= 10)) throw Error("CONTENT_CADENCE_LIMIT_INVALID");
  const ordered = [...rows].sort((a,b) =>
    b.score - a.score || b.confidence - a.confidence || a.id.localeCompare(b.id));
  const translators = ordered.filter(r => r.score >= 75 && r.confidence >= 80 &&
    r.targetDestinationKind === GrowthOpportunityDestinationKind.TRANSLATOR)
    .slice(0, limits.translator);
  const translatorIds = new Set(translators.map(r => r.id));
  const ideas = ordered.filter(r => !translatorIds.has(r.id) &&
    r.score >= 70 && r.confidence >= 75 &&
    r.targetDestinationKind === GrowthOpportunityDestinationKind.FUTURE_IDEAS)
    .slice(0, limits.idea);
  return [
    ...translators.map(r => ({ id: r.id, kind: "TRANSLATOR" as const })),
    ...ideas.map(r => ({ id: r.id, kind: "IDEA" as const })),
  ];
}

const researchKeywordSlug = (keyword: string) => keyword.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60);
export function selectResearchTranslatorSignal(signals: unknown[], skipKeywords: ReadonlySet<string> = new Set()) {
  return signals.flatMap(raw => {
    if (!raw || typeof raw !== "object") return [];
    const item = raw as Record<string, unknown>;
    const keyword = typeof item.keyword === "string" ? item.keyword.trim() : "";
    const score = Number(item.evidenceScore);
    const growth = [item.marketGrowthWeek, item.marketGrowthMonth, item.marketGrowthYear]
      .map(value => typeof value === "number" ? value : Number.NEGATIVE_INFINITY)
      .find(value => Number.isFinite(value) && value > 0) ?? Number.NEGATIVE_INFINITY;
    if (item.suggestedKind !== "TRANSLATOR" || item.source !== "PINTEREST_TRENDS" ||
        !/^[A-Za-z0-9][A-Za-z0-9 '&-]{2,89}$/.test(keyword) ||
        /ignore|instructions|prompt|system|script/i.test(keyword) ||
        skipKeywords.has(researchKeywordSlug(keyword)) ||
        !Number.isInteger(score) || score < 65 || !Number.isFinite(growth)) return [];
    return [{ keyword, score, growth }];
  }).sort((a, b) => b.score - a.score || b.growth - a.growth || a.keyword.localeCompare(b.keyword))[0] ?? null;
}

/**
 * Single-ID scoped job lifecycle. Existing decision handlers can enqueue one
 * separate execution job; it is NEVER auto-claimed alongside a decision.
 * Every job requires its own 240s activation lease and result inspection.
 * No retry on uncertainty. Content quotas, AI project isolation, uniqueness
 * and quality checks remain in the original application handlers.
 */
export async function runScopedContentJob(input: {
  type: GrowthJobType; key: string; payload?: Record<string, string>;
  existingJobId?: string;
}) {
  const deadline = new Date(Date.now() + LEASE_MS);
  let admitted = false;
  let jobId: string | null = null;
  try {
    jobId = await prisma.$transaction(async tx => {
      const settings = await tx.growthSettings.findUnique({
        where: { id: "global" },
        select: { enabled: true, attributionEnabled: true, workerActivationExpiresAt: true },
      });
      // Only correctly bound, future owner-approved Pin jobs may coexist.
      // A claimed/running publisher, malformed approval or any other active
      // job blocks content preparation before the global activation lease.
      const blocking = await countBlockingGrowthJobs(
        tx, input.existingJobId ? [input.existingJobId] : [],
      );
      if (!settings || settings.enabled || settings.attributionEnabled ||
          settings.workerActivationExpiresAt !== null || blocking > 0) {
        throw Error("CONTENT_WORKER_NOT_IDLE");
      }
      let job;
      if (input.existingJobId) {
        job = await tx.growthJob.findUnique({
          where: { id: input.existingJobId },
          select: { id: true, type: true, status: true, attemptCount: true },
        });
        if (!job || job.type !== input.type ||
            job.status !== GrowthJobStatus.PENDING || job.attemptCount !== 0) {
          throw Error("CONTENT_EXECUTION_NOT_NEW");
        }
      } else {
        const exists = await tx.growthJob.findUnique({
          where: { idempotencyKey: input.key }, select: { id: true },
        });
        if (exists) throw Error("CONTENT_JOB_ALREADY_ATTEMPTED");
        job = await tx.growthJob.create({
          data: { type: input.type, idempotencyKey: input.key,
            payload: input.payload || {}, maxAttempts: 1 },
          select: { id: true },
        });
      }
      const changed = await tx.growthSettings.updateMany({
        where: { id: "global", enabled: false, attributionEnabled: false,
          workerActivationExpiresAt: null },
        data: { enabled: true, workerActivationExpiresAt: deadline,
          configVersion: { increment: 1 } },
      });
      if (changed.count !== 1) throw Error("CONTENT_LEASE_RACE");
      await recordGrowthActivity({
        actorKind: GrowthActivityActorKind.SYSTEM, entityType: "GrowthJob",
        entityId: job.id, action: "AUTONOMOUS_CONTENT_JOB_ADMITTED",
        correlationKey: input.key, summary: {
          type: input.type, mode: "ONE_JOB_PREPARE", maxAttempts: 1,
        },
      }, tx);
      return job.id;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 10_000 });
    admitted = true;
    const result = await runGrowthWorker({
      onlyJobId: jobId, batchSize: 1, workerId: "growth-preparation-" + input.type.toLowerCase(),
      rolloutConfig: ROLLOUT,
    });
    if (result.status !== "COMPLETED" || result.claimed !== 1 ||
        result.succeeded !== 1 || result.failed !== 0) {
      throw Error("CONTENT_WORKER_JOB_FAILED");
    }
  } finally {
    if (admitted) await revokeGrowthWorkerActivation(deadline);
  }
  const [state, settings] = await Promise.all([
    prisma.growthJob.findUnique({ where: { id: jobId! }, select: { status: true } }),
    prisma.growthSettings.findUnique({ where: { id: "global" },
      select: { enabled: true, workerActivationExpiresAt: true } }),
  ]);
  if (!state || state.status !== GrowthJobStatus.SUCCEEDED ||
      !settings || settings.enabled || settings.workerActivationExpiresAt !== null) {
    throw Error("CONTENT_JOB_POSTCONDITION_FAILED");
  }
  return jobId!;
}

/**
 * Fallback when there is no usable market research: a new translator for the
 * audience of our best-performing translators on Pinterest. One per UTC day.
 */
async function preparePerformanceBackedTranslator(day: string) {
  const rows = await loadTranslatorPerformance(day);
  const avoid: string[] = [];
  // At most two attempts a day: if the first idea is a duplicate of an existing
  // Translator it is rejected and one more is tried that avoids it.
  for (let attempt = 1; attempt <= 2; attempt++) {
    const idea = buildPerformanceIdea(rows, avoid);
    if (!idea) return { selected: 0, prepared: 0, status: "RESEARCH_MISSING" as const };
    const idempotencyKey = "performance-idea-translator:" + day + (attempt > 1 ? ":" + attempt : "");
    const prior = await prisma.growthDecision.findUnique({ where: { idempotencyKey } });
    let decisionId: string;
    if (prior) {
      if (prior.status !== GrowthDecisionStatus.PROPOSED) {
        const rejected = (prior.evidence as { rejectedName?: unknown } | null)?.rejectedName;
        // A closed attempt (duplicate OR failed quality check) still leaves the
        // second of the two daily attempts available.
        if (attempt < 2) { if (typeof rejected === "string") avoid.push(rejected); continue; }
        return { selected: 0, prepared: 0, status: "ALREADY_ATTEMPTED" as const };
      }
      decisionId = prior.id;
    } else {
      const decision = await prisma.growthDecision.create({ data: {
        opportunityId: null,
        type: "CREATE_TRANSLATOR",
        status: GrowthDecisionStatus.PROPOSED,
        decisionModelVersion: TRANSLATOR_AUTOPILOT_VERSION,
        qualityModelVersion: TRANSLATOR_QUALITY_VERSION,
        dedupeModelVersion: TRANSLATOR_DEDUPE_VERSION,
        confidence: idea.score,
        reasonCodes: ["TOP_TRANSLATOR_PERFORMANCE_IDEA", "ORIGINAL_TRANSLATOR_REQUIRED"],
        idempotencyKey,
        evidence: {
          opportunityType: "TOP_PERFORMER_COMPANION",
          score: idea.score,
          confidence: idea.score,
          evidenceQuality: "KNOWN",
          clusterName: idea.clusterName,
          topPerformers: idea.winners,
          intendedNeed: idea.intendedNeed,
          sourceReasonCodes: ["TOP_TRANSLATOR_PERFORMANCE_IDEA", "EDITORIAL_QUALITY_AND_DEDUPE_REQUIRED"],
          representativePins: [],
          mappedTranslatorIds: [],
        } as Prisma.InputJsonValue,
      } });
      decisionId = decision.id;
      await recordGrowthActivity({
        actorKind: GrowthActivityActorKind.WORKER,
        entityType: "GrowthDecision", entityId: decision.id,
        action: "PERFORMANCE_TRANSLATOR_DECISION_CREATED",
        toState: decision.status,
        correlationKey: idempotencyKey,
        summary: { winners: idea.winners.map(item => item.slug), attempt },
      });
    }
    await runScopedContentJob({ type: GrowthJobType.TRANSLATOR_AUTOPILOT_EXECUTE,
      key: idempotencyKey + ":execute", payload: { decisionId } });
    const final = await prisma.growthDecision.findUnique({ where: { id: decisionId }, select: { status: true, evidence: true } });
    if (final?.status === GrowthDecisionStatus.COMPLETED) {
      return { selected: 1, prepared: 1, status: "PREPARED" as const };
    }
    const rejected = (final?.evidence as { rejectedName?: unknown } | null)?.rejectedName;
    if (attempt < 2 && typeof rejected === "string") { avoid.push(rejected); continue; }
    // Quality failure (not budget): spend the second daily attempt on a fresh generation.
    if (attempt < 2 && final?.status === GrowthDecisionStatus.FAILED_TERMINAL) continue;
    return { selected: 1, prepared: 0, status: "QUALITY_OR_BUDGET_BLOCKED" as const };
  }
  return { selected: 0, prepared: 0, status: "ALREADY_ATTEMPTED" as const };
}

async function prepareResearchBackedTranslator(day: string, desired: number) {
  if (desired <= 0) return { selected: 0, prepared: 0, status: "OWNER_DISABLED" as const };
  const dayStart = new Date(day + "T00:00:00.000Z");
  const research = await prisma.growthActivity.findFirst({
    where: {
      entityType: "GrowthMarketResearch",
      entityId: "US:growing",
      action: "MARKET_DISCOVERY_REVIEW_READY",
      createdAt: { gte: new Date(dayStart.getTime() - 24 * 60 * 60_000), lt: new Date(dayStart.getTime() + 86_400_000) },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, createdAt: true, summary: true },
  });
  if (!research) return preparePerformanceBackedTranslator(day);
  const summary = research.summary as { signals?: unknown } | null;
  const signals = Array.isArray(summary?.signals) ? summary.signals : [];
  // A keyword already attempted (and closed) today must not block the day:
  // move on to the next-best trend so a failed attempt is never the only try.
  const attemptedToday = await prisma.growthDecision.findMany({
    where: { idempotencyKey: { startsWith: "market-gap-translator:" + day + ":" }, status: { not: GrowthDecisionStatus.PROPOSED } },
    select: { idempotencyKey: true },
  });
  const skip = new Set(attemptedToday.map(row => row.idempotencyKey.slice(("market-gap-translator:" + day + ":").length)));
  const candidate = selectResearchTranslatorSignal(signals, skip);
  if (candidate) {
    const idempotencyKey = "market-gap-translator:" + day + ":" + researchKeywordSlug(candidate.keyword);
    const prior = await prisma.growthDecision.findUnique({ where: { idempotencyKey } });
    if (prior) {
      if (prior.status !== GrowthDecisionStatus.PROPOSED) return { selected: 0, prepared: 0, status: "ALREADY_ATTEMPTED" as const };
      await runScopedContentJob({ type: GrowthJobType.TRANSLATOR_AUTOPILOT_EXECUTE,
        key: idempotencyKey + ":execute", payload: { decisionId: prior.id } });
      const final = await prisma.growthDecision.findUnique({ where: { id: prior.id }, select: { status: true } });
      const complete = final?.status === GrowthDecisionStatus.COMPLETED;
      return { selected: 1, prepared: complete ? 1 : 0, status: complete ? "REUSED" as const : "QUALITY_OR_BUDGET_BLOCKED" as const };
    }
    const decision = await prisma.growthDecision.create({ data: {
      opportunityId: null,
      type: "CREATE_TRANSLATOR",
      status: GrowthDecisionStatus.PROPOSED,
      decisionModelVersion: TRANSLATOR_AUTOPILOT_VERSION,
      qualityModelVersion: TRANSLATOR_QUALITY_VERSION,
      dedupeModelVersion: TRANSLATOR_DEDUPE_VERSION,
      confidence: Math.min(95, candidate.score),
      reasonCodes: ["PINTEREST_TREND_MARKET_GAP", "ORIGINAL_TRANSLATOR_REQUIRED"],
      idempotencyKey,
      evidence: {
        opportunityType: "PIN_TREND_MARKET_GAP",
        score: candidate.score,
        confidence: Math.min(95, candidate.score),
        evidenceQuality: "KNOWN",
        clusterName: candidate.keyword,
        marketResearch: {
          activityId: research.id,
          source: "PINTEREST_TRENDS",
          observedAt: research.createdAt.toISOString(),
          positiveGrowthWindow: candidate.growth,
        },
        intendedNeed: `Research-backed topic from current Pinterest Trends demand: ${candidate.keyword} (${candidate.growth}% growth in a recent observed window). Create an original SayTwist Translator with a distinct, practical transformation, useful controls, original examples and FAQs. Do not copy competitor or source prompts.`,
        sourceReasonCodes: ["PINTEREST_TREND_MARKET_GAP", "EDITORIAL_QUALITY_AND_DEDUPE_REQUIRED"],
        representativePins: [],
        mappedTranslatorIds: [],
      } as Prisma.InputJsonValue,
    } });
    await recordGrowthActivity({
      actorKind: GrowthActivityActorKind.WORKER,
      entityType: "GrowthDecision", entityId: decision.id,
      action: "RESEARCHED_TRANSLATOR_DECISION_CREATED",
      toState: decision.status,
      correlationKey: idempotencyKey,
      summary: { marketResearchId: research.id, source: "PINTEREST_TRENDS", keyword: candidate.keyword, evidenceScore: candidate.score },
    });
    await runScopedContentJob({ type: GrowthJobType.TRANSLATOR_AUTOPILOT_EXECUTE,
      key: idempotencyKey + ":execute", payload: { decisionId: decision.id } });
    const final = await prisma.growthDecision.findUnique({ where: { id: decision.id }, select: { status: true } });
    const complete = final?.status === GrowthDecisionStatus.COMPLETED;
    return { selected: 1, prepared: complete ? 1 : 0, status: complete ? "PREPARED" as const : "QUALITY_OR_BUDGET_BLOCKED" as const };
  }
  const fallback = await preparePerformanceBackedTranslator(day);
  return fallback.status === "RESEARCH_MISSING"
    ? { selected: 0, prepared: 0, status: "NO_QUALIFIED_RESEARCH" as const }
    : fallback;
}

export async function runAutonomousPreparation(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error("DATE_INVALID");
  const at = new Date(day + "T00:00:00.000Z");
  if (at.toISOString().slice(0, 10) !== day) throw Error("DATE_INVALID");
  const sourceJobs = ["strategy", "opportunity", "learning"].map(stage =>
    "growth-cycle-v1:" + day + ":" + stage);
  const sources = await prisma.growthJob.findMany({
    where: { idempotencyKey: { in: sourceJobs }, status: GrowthJobStatus.SUCCEEDED },
    select: { idempotencyKey: true },
  });
  if (sources.length !== 3) throw Error("CURRENT_ANALYSIS_MISSING");
  const opportunities = await prisma.growthOpportunity.findMany({
    where: {
      status: GrowthOpportunityStatus.OPEN,
      evidenceQuality: GrowthOpportunityEvidenceQuality.KNOWN,
      analysisRun: { is: {
        analysisDate: at, intelligenceModelVersion: OPPORTUNITY_INTELLIGENCE_VERSION,
      } },
    },
    select: { id: true, score: true, confidence: true, targetDestinationKind: true },
    orderBy: [{ score: "desc" }, { confidence: "desc" }, { id: "asc" }],
    take: 30,
  });
  // Owner cadence is a target, not an exemption from the existing
  // transactional content caps or separately reserved OpenAI budget.
  // Recheck persisted content counts before creating any paid jobs.
  const [policy, settings, translatorsCreatedToday, ideasCreatedThisWeek] =
    await Promise.all([
      getGrowthCadencePolicy(),
      prisma.growthSettings.findUnique({ where: { id: "global" },
        select: { translatorCreatesPerDayCap: true, ideaCreatesPerWeekCap: true,
          aiDailyBudgetCents: true, aiMonthlyBudgetCents: true } }),
      Promise.all([
        prisma.growthContentVersion.count({ where: {
          action: "CREATE", createdAt: { gte: at, lt: new Date(at.getTime() + 86_400_000) } } }),
        prisma.growthContentVersion.count({ where: {
          action: "CREATE", createdAt: { gte: at, lt: new Date(at.getTime() + 86_400_000) },
          decision: { is: { evidence: { path: ["winnerSwap"], equals: true } } } } }),
      ]).then(([all, winners]) => all - winners),
      prisma.growthIdeaVersion.count({ where: {
        action: "CREATE",
        createdAt: { gte: new Date(at.getTime() -
          ((at.getUTCDay() + 6) % 7) * 86_400_000),
          lt: new Date(at.getTime() + 86_400_000) },
      } }),
    ]);
  if (!settings) throw Error("CONTENT_CADENCE_SETTINGS_MISSING");
  const remainingTranslatorCap = Math.max(0,
    Math.min(10, settings.translatorCreatesPerDayCap) - translatorsCreatedToday);
  const qualifiedTranslators = opportunities.filter(r =>
    r.score >= 75 && r.confidence >= 80 &&
    r.targetDestinationKind === GrowthOpportunityDestinationKind.TRANSLATOR);
  // Opportunity scoring uses evidence-qualified real Pinterest signals.
  // Never infer STRONG from a missing or partial opportunity.
  const performance = qualifiedTranslators.length === 0 ? "UNKNOWN" :
    qualifiedTranslators.some(r => r.score >= 90 && r.confidence >= 90) ?
      "STRONG" : qualifiedTranslators.every(r => r.score < 80) ? "WEAK" : "NORMAL";
  // Winner Pins (>= impression threshold on an anythingtranslate link) are created
  // right away, outside the daily cap. AI budget and quality gates still apply.
  const winnerConversionIds = new Set<string>();
  {
    const pending = await prisma.growthViralConversion.findMany({
      where: { status: "PROPOSED", decisionId: { not: null } }, orderBy: { createdAt: "asc" }, take: 50,
    });
    for (const conversion of pending) {
      const decision = await prisma.growthDecision.findUnique({ where: { id: conversion.decisionId! } });
      if (!decision || !isWinnerDecisionEvidence(decision.evidence)) continue;
      winnerConversionIds.add(conversion.id);
      if (decision.status !== "PROPOSED") continue;
      await runScopedContentJob({ type: GrowthJobType.TRANSLATOR_AUTOPILOT_EXECUTE,
        key: "viral-native-execute:" + conversion.id, payload: { decisionId: decision.id } });
    }
  }
  let qualifiedViralCount = 0;
  if (process.env.GROWTH_V2_INTELLIGENCE_ENABLED === "true") {
    const { prepareViralWinnerConversions } = await import("@/lib/growth/viral/conversion");
    await prepareViralWinnerConversions(new Date());
    qualifiedViralCount = await prisma.growthViralConversion.count({ where: { status: "PROPOSED", decisionId: { not: null }, id: { notIn: [...winnerConversionIds] } } });
  }
  const plannedTranslator = decideDailyChannelCadence(policy.translatorCreates, {
    eligibleOpportunities: qualifiedTranslators.length + qualifiedViralCount, performance: qualifiedViralCount ? "STRONG" : performance,
    authorizedDailyLimit: Math.min(10, settings.translatorCreatesPerDayCap),
    completedToday: translatorsCreatedToday, pendingToday: 0,
    // This is only a planning ceiling. Each paid attempt still needs
    // the independent, atomic Growth AI budget reservation.
    budgetedAdditionalCapacity: settings.aiDailyBudgetCents > 0 &&
      settings.aiMonthlyBudgetCents > 0 ? remainingTranslatorCap : 0,
    operationallyReady: true,
  });
  // Source-interest winners have priority within the SAME authorized creation
  // target and transactional budget/content caps as ordinary opportunities.
  let viralPrepared = 0;
  if (process.env.GROWTH_V2_INTELLIGENCE_ENABLED === "true" && plannedTranslator.additionalPlanned > 0) {
    const { prepareViralWinnerConversions } = await import("@/lib/growth/viral/conversion");
    await prepareViralWinnerConversions(new Date());
    const conversions = await prisma.growthViralConversion.findMany({
      where: { status: "PROPOSED", decisionId: { not: null }, id: { notIn: [...winnerConversionIds] } },
      orderBy: { createdAt: "asc" }, take: plannedTranslator.additionalPlanned,
    });
    for (const conversion of conversions) {
      const decision = await prisma.growthDecision.findUnique({ where: { id: conversion.decisionId! } });
      if (decision?.status !== "PROPOSED") continue;
      await runScopedContentJob({ type: GrowthJobType.TRANSLATOR_AUTOPILOT_EXECUTE,
        key: "viral-native-execute:" + conversion.id,
        payload: { decisionId: decision.id } });
      viralPrepared++;
    }
  }
  const selected = planContentOpportunities(opportunities, {
    translator: Math.max(0, plannedTranslator.additionalPlanned - viralPrepared),
    idea: Math.max(0, Math.min(1,
      settings.ideaCreatesPerWeekCap - ideasCreatedThisWeek)),
  });
  let prepared = 0;
  for (const item of selected) {
    const isTranslator = item.kind === "TRANSLATOR";
    const kind = isTranslator ? GrowthJobType.TRANSLATOR_AUTOPILOT_DECIDE
      : GrowthJobType.IDEA_AUTOPILOT_DECIDE;
    const modelVersion = isTranslator ? TRANSLATOR_AUTOPILOT_VERSION : IDEA_AUTOPILOT_VERSION;
    const key = "growth-content-v1:" + day + ":" + item.kind + ":" + item.id;
    const decisionJob = await runScopedContentJob({
      type: kind, key, payload: { opportunityId: item.id,
        decisionModelVersion: modelVersion },
    });
    const decision = await prisma.growthDecision.findFirst({
      where: { opportunityId: item.id, decisionModelVersion: modelVersion },
      select: { id: true, status: true, executionJobId: true,
        translatorId: true, ideaId: true },
      orderBy: { createdAt: "desc" },
    });
    if (!decision) throw Error("DECISION_NOT_RECORDED");
    if (decision.executionJobId) {
      await runScopedContentJob({
        type: isTranslator ? GrowthJobType.TRANSLATOR_AUTOPILOT_EXECUTE
          : GrowthJobType.IDEA_AUTOPILOT_EXECUTE,
        key: key + ":execute", existingJobId: decision.executionJobId,
      });
    }
    const final = await prisma.growthDecision.findUnique({
      where: { id: decision.id }, select: {
        id: true, status: true, translatorId: true, ideaId: true,
      },
    });
    if (final?.status === GrowthDecisionStatus.COMPLETED) prepared++;
    // New Translator and Idea assets are deliberately created unpublished.
    // Do not prepare a destination Pin until it is publicly active and verified.
    // The existing daily-fresh AI pipeline handles already published Translators.
    // Retain the direct decision job for immutable traceability, not as
    // permission to publish. Publishing still requires per-Pin ADMIN approval.
    if (!decisionJob) throw Error("DECISION_JOB_MISSING");
  }
  let researchedTranslator = { selected: 0, prepared: 0, status: "NOT_NEEDED" as string };
  if (policy.dailyPlan.newTranslatorPins > 0 && qualifiedTranslators.length === 0 &&
      qualifiedViralCount === 0 && remainingTranslatorCap > 0 &&
      policy.translatorCreates.mode !== "PAUSED") {
    researchedTranslator = await prepareResearchBackedTranslator(day, policy.dailyPlan.newTranslatorPins);
  }
  return { selected: selected.length + viralPrepared + researchedTranslator.selected,
    prepared: prepared + viralPrepared + researchedTranslator.prepared,
    researchedTranslator: researchedTranslator.status };
}

async function main() {
  try {
    const { day } = assertAutonomousContentRuntime(process.env,
      readFileSync(".deployed-release", "utf8").trim(), {
        username: os.userInfo().username, uid: process.getuid?.() ?? -1,
        cwd: process.cwd(), node: process.execPath,
      });
    const result = await runAutonomousPreparation(day);
    console.log("GROWTH_AUTONOMOUS_CONTENT=PASSED");
    console.log("GROWTH_AUTONOMOUS_DECISIONS=" + result.selected);
    console.log("GROWTH_AUTONOMOUS_CONTENT_PREPARED=" + result.prepared);
    console.log("GROWTH_AUTONOMOUS_RESEARCH_TRANSLATOR=" + result.researchedTranslator);
    console.log("GROWTH_AUTONOMOUS_PIN_CANDIDATES=0");
    console.log("GROWTH_AUTONOMOUS_PUBLICATIONS=0");
  } catch (error) {
    // Only a fixed upper-case reason code (or the error class) is ever printed,
    // never a message that could carry provider or credential text.
    const message = error instanceof Error ? error.message : "";
    const reason = /^[A-Z][A-Z0-9_]{2,60}$/.test(message)
      ? message
      : error instanceof Error
        ? error.name.replace(/[^A-Za-z0-9_]/g, "").slice(0, 60)
        : "UNKNOWN";
    console.error("GROWTH_AUTONOMOUS_CONTENT=BLOCKED:" + (reason || "UNKNOWN"));
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect().catch(() => { process.exitCode = 1; });
  }
}
if (process.env.GROWTH_AUTONOMOUS_CONTENT_ENTRYPOINT === "true") void main();
