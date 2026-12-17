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
const blockReasons = new Map<string, string>();
/** Why the last activation attempt for this translator was refused (for the owner alert). */
export function winnerActivationBlockReason(translatorId: string): string | null {
  return blockReasons.get(translatorId) ?? null;
}

export async function activateWinnerTranslator(translatorId: string, reason = "WINNER_SOURCE_PIN"): Promise<boolean> {
  blockReasons.delete(translatorId);
  const block = (why: string) => { blockReasons.set(translatorId, why); return "NO" as const; };
  const outcome = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "Translator" WHERE "id" = ${translatorId} FOR UPDATE`;
    const fresh = await readTranslatorSnapshot(translatorId, tx);
    if (!fresh || fresh.translator.archivedAt) return block("missing or archived");
    if (fresh.translator.isActive) return "LIVE" as const;
    const origin = await tx.growthContentVersion.findFirst({
      where: { translatorId, action: "CREATE", actorKind: "WORKER" },
      select: { checksum: true, version: true }, orderBy: { version: "asc" },
    });
    const latest = await tx.growthContentVersion.findFirst({
      where: { translatorId }, select: { checksum: true }, orderBy: { version: "desc" } });
    // Growth-created drafts must be unedited since creation. A matched translator that
    // was created by hand (no Growth origin) is still activated, after every check below.
    if (origin && latest?.checksum !== fresh.checksum) return block("edited since it was created");
    const cats = await tx.category.findMany({
      where: { id: { in: fresh.snapshot.categories.map(x => x.id) }, isActive: true, archivedAt: null },
      select: { id: true } });
    if (cats.length !== fresh.snapshot.categories.length) return block("a category is inactive or missing");
    if (!strictPublicTranslatorSeo(fresh.snapshot)) {
      const sn = fresh.snapshot;
      return block(`SEO/editorial limits not met (seoTitle ${(sn.seoTitle || "").trim().length}/25-75, seoDescription ${(sn.seoDescription || "").trim().length}/70-170)`);
    }
    const quality = validateTranslatorQuality(snapshotToTranslatorInput(fresh.snapshot), {
      activeCategoryIds: new Set(cats.map(x => x.id)) });
    if (!quality.valid) return block("quality check: " + quality.diagnostics.map(d => d.code).slice(0, 4).join(", "));
    const peers = await tx.translator.findMany({
      where: { id: { not: translatorId }, archivedAt: null },
      select: { id: true, name: true, slug: true, archivedAt: true, promptInstructions: true,
        sourceLabel: true, targetLabel: true,
        categories: { select: { category: { select: { slug: true } } } } },
      orderBy: [{ slug: "asc" }], take: MAX_DEDUPE_CANDIDATES + 1 });
    if (peers.length > MAX_DEDUPE_CANDIDATES) return block("too many translators to dedupe");
    const dup = classifyTranslatorDuplicate({
      name: fresh.snapshot.name, slug: fresh.snapshot.slug, promptPurpose: fresh.snapshot.promptInstructions,
      sourceLabel: fresh.snapshot.sourceLabel, targetLabel: fresh.snapshot.targetLabel,
      categorySlugs: fresh.snapshot.categories.map(x => x.slug), archivedAt: null,
    }, peers.map(p => ({ id: p.id, name: p.name, slug: p.slug, promptPurpose: p.promptInstructions,
      sourceLabel: p.sourceLabel, targetLabel: p.targetLabel, archivedAt: p.archivedAt,
      categorySlugs: p.categories.map(c => c.category.slug) })));
    if (dup.classification !== "DISTINCT" && dup.classification !== "RELATED_DISTINCT") return block("duplicate of " + (dup.match?.slug ?? "an existing translator"));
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
