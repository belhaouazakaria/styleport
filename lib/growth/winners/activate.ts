import { Prisma } from "@prisma/client";
import { invalidatePublicTranslatorCaches } from "@/lib/data/translator-cache-invalidation";
import { recordGrowthActivity } from "@/lib/growth/activity";
import { MAX_DEDUPE_CANDIDATES } from "@/lib/growth/translator/constants";
import { classifyTranslatorDuplicate } from "@/lib/growth/translator/dedupe";
import { validateTranslatorQuality } from "@/lib/growth/translator/quality";
import { readTranslatorSnapshot, snapshotToTranslatorInput } from "@/lib/growth/translator/snapshot";
import { prisma } from "@/lib/prisma";
import { strictPublicTranslatorSeo } from "@/workers/growth-auto-translator-publish";

/** Publish ONE inactive translator matched to a detected winner, after the
 * same strict SEO, quality and duplicate checks as the daily auto-publisher.
 * Returns true only when the translator is live. A Growth-created draft that
 * a person edited after creation is left alone (checksum/version guard). */
export async function activateWinnerTranslator(translatorId: string, reason = "WINNER_SOURCE_PIN"): Promise<boolean> {
  const outcome = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "Translator" WHERE "id" = ${translatorId} FOR UPDATE`;
    const fresh = await readTranslatorSnapshot(translatorId, tx);
    if (!fresh || fresh.translator.archivedAt) return "NO" as const;
    if (fresh.translator.isActive) return "LIVE" as const;
    const origin = await tx.growthContentVersion.findFirst({
      where: { translatorId, action: "CREATE", actorKind: "WORKER" },
      select: { checksum: true, version: true }, orderBy: { version: "asc" },
    });
    const latest = await tx.growthContentVersion.findFirst({
      where: { translatorId }, select: { checksum: true }, orderBy: { version: "desc" } });
    // Growth-created drafts must be unedited since creation. A matched translator that
    // was created by hand (no Growth origin) is still activated, after every check below.
    if (origin && latest?.checksum !== fresh.checksum) return "NO" as const;
    const cats = await tx.category.findMany({
      where: { id: { in: fresh.snapshot.categories.map(x => x.id) }, isActive: true, archivedAt: null },
      select: { id: true } });
    if (cats.length !== fresh.snapshot.categories.length || !strictPublicTranslatorSeo(fresh.snapshot)) return "NO" as const;
    const quality = validateTranslatorQuality(snapshotToTranslatorInput(fresh.snapshot), {
      activeCategoryIds: new Set(cats.map(x => x.id)) });
    if (!quality.valid) return "NO" as const;
    const peers = await tx.translator.findMany({
      where: { id: { not: translatorId }, archivedAt: null },
      select: { id: true, name: true, slug: true, archivedAt: true, promptInstructions: true,
        sourceLabel: true, targetLabel: true,
        categories: { select: { category: { select: { slug: true } } } } },
      orderBy: [{ slug: "asc" }], take: MAX_DEDUPE_CANDIDATES + 1 });
    if (peers.length > MAX_DEDUPE_CANDIDATES) return "NO" as const;
    const dup = classifyTranslatorDuplicate({
      name: fresh.snapshot.name, slug: fresh.snapshot.slug, promptPurpose: fresh.snapshot.promptInstructions,
      sourceLabel: fresh.snapshot.sourceLabel, targetLabel: fresh.snapshot.targetLabel,
      categorySlugs: fresh.snapshot.categories.map(x => x.slug), archivedAt: null,
    }, peers.map(p => ({ id: p.id, name: p.name, slug: p.slug, promptPurpose: p.promptInstructions,
      sourceLabel: p.sourceLabel, targetLabel: p.targetLabel, archivedAt: p.archivedAt,
      categorySlugs: p.categories.map(c => c.category.slug) })));
    if (dup.classification !== "DISTINCT" && dup.classification !== "RELATED_DISTINCT") return "NO" as const;
    const done = await tx.translator.updateMany({ where: { id: translatorId, isActive: false, archivedAt: null }, data: { isActive: true } });
    if (done.count !== 1) return "NO" as const;
    await recordGrowthActivity({
      actorKind: "SYSTEM", entityType: "Translator", entityId: translatorId,
      action: "TRANSLATOR_AUTONOMOUSLY_PUBLISHED", correlationKey: "growth-winner-translator-publish:" + translatorId,
      fromState: "INACTIVE", toState: "ACTIVE", summary: { reason } }, tx);
    return "LIVE" as const;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15_000 });
  if (outcome === "LIVE") invalidatePublicTranslatorCaches();
  return outcome === "LIVE";
}
