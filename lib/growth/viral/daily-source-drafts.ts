import { prisma } from "@/lib/prisma";
import { readDailyRotation } from "@/lib/growth/portfolio/daily-rotation-store";
import { pickDiverseSources, rateSourceTranslator, sourceFamilyKey } from "@/lib/growth/viral/rating";
import { prepareOriginalSourcePinDraft } from "@/lib/growth/viral/source-publishing";
import { namesThirdPartyIp } from "@/lib/growth/viral/third-party-ip";
import { isNearDuplicateTopic, topicTokens } from "@/lib/growth/viral/target-diversity";

/** Most concepts one run may try (each failed image attempt reserves a 30c envelope). */
const MAX_SKIPPED_SOURCE_CONCEPTS = 2;
const SKIPPABLE_SOURCE_REASONS = new Set([
  "IMAGE_PROVIDER_OUTCOME_UNKNOWN",
  "IMAGE_PROVIDER_REJECTED",
  "SOURCE_CREATIVE_TOPIC_INVALID",
  "SOURCE_DRAFT_QUALITY_WITHDRAWN",
  "SOURCE_DRAFT_NOT_ELIGIBLE",
  "SOURCE_DRAFT_CONFLICT",
  "SOURCE_DRAFT_RACE",
]);

/** The fixed reason code when a failure is specific to one concept, else null. */
function sourceSkipReason(error: unknown): string | null {
  const typed = error instanceof Error ? (error as Error & { reason?: unknown }) : null;
  const reason = typeof typed?.reason === "string" ? typed.reason : (typed?.message ?? "");
  return SKIPPABLE_SOURCE_REASONS.has(reason) ? reason : null;
}

/**
 * PREPARE ONLY. The isolated AI runner generates truthful source-linked art for the
 * selected rotating account's editorial share. Does not set account/board,
 * approve, queue Pinterest writes or access third-party assets.
 *
 * All source concepts must already be discovered through the existing
 * robots-aware, once-per-day allowlisted catalog request.
 */
export async function prepareDailySourceCreativeDrafts(
  now: Date,
  aiRunner = false,
) {
  // Discovery remains a read-only research runner with no AI credentials.
  // Discovered concepts form the durable queue consumed by the isolated fresh runner.
  if (!aiRunner)
    return {
      status: "AI_RUNNER_REQUIRED" as const,
      created: 0,
      desired: 0,
      pinterestWrites: 0,
      aiCalls: 0,
    };
  if (!Number.isFinite(now.getTime())) throw Error("SOURCE_DAILY_DATE_INVALID");
  const policy = await prisma.growthViralProgramSettings.findUnique({
    where: { id: "global" },
    select: { mode: true },
  });
  if (policy?.mode !== "ACTIVE")
    return {
      status: "REVIEW_ONLY" as const,
      created: 0,
      desired: 0,
      pinterestWrites: 0,
      aiCalls: 0,
    };
  const rotation = await readDailyRotation(now);
  if (!rotation.accountId)
    return {
      status: "NO_ACCOUNT" as const,
      created: 0,
      desired: 0,
      pinterestWrites: 0,
      aiCalls: 0,
    };
  const day = now.toISOString().slice(0, 10);
  const start = new Date(day + "T00:00:00.000Z");
  const end = new Date(start.getTime() + 86_400_000);
  const already = await prisma.growthViralPinTest.count({
    // Rejected drafts do not count: a rejected idea must be replaced so the
    // day's allocation still fills.
    where: {
      channel: "SOURCE",
      status: { not: "CANCELLED" },
      createdAt: { gte: start, lt: end },
    },
  });
  const remaining = Math.max(0, rotation.source - already);
  if (remaining === 0)
    return {
      status: "SATISFIED" as const,
      created: 0,
      desired: rotation.source,
      pinterestWrites: 0,
      aiCalls: 0,
    };
  const concepts = await prisma.growthViralConcept.findMany({
    where: {
      status: "DISCOVERED",
      linkedTranslatorId: null,
      pinTests: { none: { channel: "SOURCE", status: { not: "CANCELLED" } } },
    },
    select: { id: true, title: true, sourceUrl: true },
    orderBy: [{ lastSeenAt: "desc" }, { id: "asc" }],
    take: 250,
  });
  // Skip topics we already cover, even under a different name.
  const ownTopics = (
    await prisma.translator.findMany({
      where: { isActive: true, archivedAt: null },
      select: { name: true, slug: true },
    })
  ).flatMap((t) => [topicTokens(t.name), topicTokens(t.slug)]);
  const ranked = concepts
    .filter((concept) => !namesThirdPartyIp(concept.title))
    .filter((concept) => !/\btranslator\s+translator\b/i.test(concept.title)) // doubled-word scrape artifacts
    .filter((concept) => !isNearDuplicateTopic(concept.title, ownTopics))
    .map((concept) => ({
      ...concept,
      rating: rateSourceTranslator(concept.title, concept.sourceUrl),
    }))
    .filter((item) => item.rating.decision === "PRIORITY")
    .sort(
      (a, b) =>
        b.rating.score - a.rating.score ||
        a.sourceUrl.localeCompare(b.sourceUrl),
    );
  if (process.env.GROWTH_V2_INTELLIGENCE_ENABLED === "true") {
    const { readNativeThemeOutcomes, nativeThemeAdjustment } =
      await import("./theme-learning");
    const outcomes = await readNativeThemeOutcomes(now);
    ranked.sort(
      (a, b) =>
        b.rating.score +
          nativeThemeAdjustment(b.title, outcomes).adjustment -
          (a.rating.score +
            nativeThemeAdjustment(a.title, outcomes).adjustment) ||
        a.sourceUrl.localeCompare(b.sourceUrl),
    );
    await prisma.growthActivity.create({
      data: {
        actorKind: "SYSTEM",
        entityType: "GrowthViralSource",
        entityId: day,
        action: "NATIVE_THEME_RESEARCH_RANKING_APPLIED",
        summary: {
          modelVersion: "native-theme-feedback-v1",
          selected: ranked
            .slice(0, remaining)
            .map((c) => ({
              conceptId: c.id,
              editorialScore: c.rating.score,
              feedback: nativeThemeAdjustment(c.title, outcomes),
            })),
          permissionOrBudgetChanges: false,
        },
      },
    });
  }
  // Never offer a near-identical concept (same title ignoring years/numbers)
  // that was already drafted, published or rejected in the last 30 days.
  const recentSource = await prisma.growthViralPinTest.findMany({
    where: { channel: "SOURCE", createdAt: { gte: new Date(now.getTime() - 30 * 86_400_000) } },
    select: { concept: { select: { title: true } } },
    take: 500,
  });
  const blockedFamilies = new Set(recentSource.map((row) => sourceFamilyKey(row.concept.title)).filter(Boolean));
  const attempted = await prisma.growthAiBudgetReservation.findMany({
    where: {
      requestKey: {
        in: ranked.map((c) => "growth:creative:source-" + c.id + ":image-1"),
      },
    },
    select: { requestKey: true },
  });
  const attemptedKeys = new Set(attempted.map((a) => a.requestKey));
  const unattempted = pickDiverseSources(
    ranked.filter((c) => !attemptedKeys.has("growth:creative:source-" + c.id + ":image-1")),
    blockedFamilies,
    250,
  );
  let created = 0;
  let skipped = 0;
  const wanted = Math.min(1, remaining);
  for (const concept of unattempted) {
    if (created >= wanted || skipped >= MAX_SKIPPED_SOURCE_CONCEPTS) break;
    try {
      // Null system actor intentionally: a draft is not an admin approval.
      await prepareOriginalSourcePinDraft(concept.id, null);
      created++;
    } catch (error) {
      // One concept the image provider refuses must not leave the whole
      // anythingtranslate share empty: it is already marked attempted (so it is
      // never retried) and the next best concept is tried instead. Spend,
      // budget and configuration failures still stop the run.
      const reason = sourceSkipReason(error);
      if (!reason) throw error;
      skipped++;
      await prisma.growthActivity.create({
        data: {
          actorKind: "SYSTEM",
          entityType: "GrowthViralSource",
          entityId: concept.id,
          action: "SOURCE_DRAFT_SKIPPED",
          summary: { day, reason, pinterestWrites: 0 },
        },
      });
    }
  }
  if (created === 0 && skipped > 0)
    return {
      status: "NO_QUALIFIED_SOURCE" as const,
      created: 0,
      desired: rotation.source,
      pinterestWrites: 0,
      aiCalls: skipped,
    };
  return {
    status:
      created > 0 ? ("PREPARED" as const) : ("NO_QUALIFIED_SOURCE" as const),
    created,
    desired: rotation.source,
    pinterestWrites: 0,
    aiCalls: created,
  };
}

/** Source drafts still missing today (rejected drafts do not count). */
export async function countMissingSourceDrafts(now: Date) {
  const day = new Date(now);
  day.setUTCHours(0, 0, 0, 0);
  const dayEnd = new Date(day.getTime() + 86_400_000);
  const [policy, rotation] = await Promise.all([
    prisma.growthViralProgramSettings.findUnique({
      where: { id: "global" },
      select: { mode: true },
    }),
    readDailyRotation(day),
  ]);
  if (policy?.mode !== "ACTIVE" || !rotation.accountId) return 0;
  const have = await prisma.growthViralPinTest.count({
    where: {
      channel: "SOURCE",
      status: { not: "CANCELLED" },
      createdAt: { gte: day, lt: dayEnd },
    },
  });
  return Math.max(0, rotation.source - have);
}
