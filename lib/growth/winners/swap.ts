import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ledgerClaim, ledgerFind, ledgerUpdate, ledgerUpsert } from "./ledger";
import { normalizeTranslatorConcept } from "@/lib/growth/viral/niche";
import {
  TRANSLATOR_AUTOPILOT_VERSION, TRANSLATOR_DEDUPE_VERSION, TRANSLATOR_QUALITY_VERSION,
} from "@/lib/growth/translator/constants";
import {
  conceptKeyFor, findWinnerCandidates, isAnythingTranslateUrl, isOwnTranslatorUrl,
  readWinnerThreshold, translatorPinUrl, WINNER_WINDOW_DAYS, type WinnerCandidate,
} from "./detect";

export type WinnerOutcome =
  | "DRY_RUN_WOULD_PREPARE" | "DRY_RUN_WOULD_SWAP" | "ALREADY_DONE"
  | "SKIPPED_ALREADY_SWAPPED" | "PREPARED_WAITING_FOR_TRANSLATOR"
  | "WAITING_FOR_ACTIVATION" | "SWAPPED" | "NEEDS_MANUAL_LINK" | "FAILED";

export type WinnerDeps = {
  /** Activate a qualified draft translator; returns true when it is live. */
  activateTranslator?: (translatorId: string) => Promise<boolean>;
  /** Pinterest destination edit. */
  updatePinLink: (p: { accountId: string; pinterestPinId: string; link: string }) => Promise<unknown>;
  /** Live link of the Pin (null = unknown). When it already points at our translator, skip. */
  readPinLink?: (p: { accountId: string; pinterestPinId: string }) => Promise<string | null>;
  /** Owner notification (Telegram/admin). Must not throw secrets. */
  notify: (message: string) => Promise<boolean>;
  /** Why activation was refused, used for the owner alert when a winner translator stays inactive. */
  activationBlockReason?: (translatorId: string) => string | null;
  /** When true the Pin link is edited through Pinterest. Default false: only tell the owner what to change. */
  autoEditLink?: boolean;
  /** Called once when a winner's translator is live and its Pin hand-off (notice or swap) just happened. Must not throw. */
  onTranslatorLive?: (translator: { id: string; slug: string; name: string }) => Promise<void>;
  now?: Date;
};

export type WinnerResult = {
  threshold: number; considered: number; dryRun: boolean;
  items: Array<{ pinterestPinId: string; title: string | null; account: string | null;
    impressions: number; saves: number; outboundClicks: number;
    outcome: WinnerOutcome; translatorSlug?: string | null; detail?: string }>;
};

type TranslatorRow = { id: string; name: string; slug: string; isActive: boolean };

function words(value: string) {
  return new Set(normalizeTranslatorConcept(value).split(" ").filter(w => w.length > 1));
}

/** Existing translator for the same topic: exact normalized name/slug, or a
 * near-identical word set. Never create a second translator when one exists. */
export function matchExistingTranslator(key: string, catalog: TranslatorRow[]): TranslatorRow | null {
  const exact = catalog.filter(t =>
    normalizeTranslatorConcept(t.name) === key || normalizeTranslatorConcept(t.slug.replace(/-/g, " ")) === key);
  if (exact.length) return exact.sort((a, b) => Number(b.isActive) - Number(a.isActive))[0];
  const target = words(key);
  if (target.size < 2) return null;
  let best: { t: TranslatorRow; score: number } | null = null;
  for (const t of catalog) {
    const w = words(t.name);
    const inter = [...target].filter(x => w.has(x)).length;
    const score = inter / new Set([...target, ...w]).size;
    if (score >= 0.8 && (!best || score > best.score)) best = { t, score };
  }
  return best?.t ?? null;
}

function safeDetail(error: unknown) {
  return (error instanceof Error ? `${error.name}: ${error.message}` : "ERROR").replace(/[^A-Za-z0-9 .,:;_\-/()]/g, " ").replace(/\s+/g, " ").slice(0, 200);
}

async function ensureConversion(c: WinnerCandidate, key: string, evidence: Prisma.InputJsonObject) {
  // Hand the winner to the existing budgeted, quality-gated translator executor.
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"winner-swap-concept:" + key}))`;
    if (!c.conceptId || !c.pinTestId) return null; // untracked Pin: nothing to hand over
    const existing = await tx.growthViralConversion.findUnique({ where: { conceptId: c.conceptId } });
    if (existing) return existing;
    const decision = await tx.growthDecision.create({
      data: {
        type: "CREATE_TRANSLATOR", status: "PROPOSED",
        idempotencyKey: "viral-native:" + c.conceptId,
        decisionModelVersion: TRANSLATOR_AUTOPILOT_VERSION,
        qualityModelVersion: TRANSLATOR_QUALITY_VERSION,
        dedupeModelVersion: TRANSLATOR_DEDUPE_VERSION,
        confidence: 95,
        reasonCodes: ["QUALIFIED_SOURCE_PIN_WINNER", "ORIGINAL_CONTENT_REQUIRED", "WINNER_IMPRESSION_THRESHOLD"],
        evidence: {
          ...evidence, opportunityType: "EXPLORE_RISING_TOPIC", score: 90, confidence: 95,
          evidenceQuality: "KNOWN",
          clusterName: (c.conceptTitle || key).replace(/\s+translator$/i, ""),
          // The winner's translator must be recreated under the identical name.
          ...(c.conceptTitle?.trim() ? {
            exactName: c.conceptTitle.trim(),
            intendedNeed: `Recreate the winning Translator idea "${c.conceptTitle.trim()}". The Translator name MUST be exactly "${c.conceptTitle.trim()}" with no changes, additions or rewording. Keep the same core idea, but write original content and do not copy source prompts, descriptions or assets.`,
          } : {}),
          sourceReasonCodes: ["ORIGINAL_CONTENT_REQUIRED", "DO_NOT_COPY_SOURCE_PROMPTS"],
          targetChecksum: null,
          representativePins: [{ title: c.conceptTitle || key,
            description: "Develop an original, useful implementation of this audience interest. Do not copy source prompts, descriptions, assets or proprietary behavior.",
            destinationPath: c.conceptSourceUrl }],
          mappedTranslatorIds: [],
        },
      },
    });
    const conversion = await tx.growthViralConversion.create({
      data: { conceptId: c.conceptId, winningPinTestId: c.pinTestId, evidence, decisionId: decision.id, status: "PROPOSED" },
    });
    await tx.growthActivity.create({ data: {
      actorKind: "SYSTEM", entityType: "GrowthViralConversion", entityId: conversion.id,
      action: "VIRAL_NATIVE_PROPOSAL_PREPARED", summary: evidence } });
    return conversion;
  });
}

/** Daily winner check. Idempotent: the ledger row is unique per Pin, a translator
 * is created at most once per concept, and a swapped Pin is never touched again. */
export async function runWinnerSwap(deps: WinnerDeps, opts: { dryRun?: boolean; maxPinterestRequests?: number } = {}): Promise<WinnerResult> {
  const now = deps.now ?? new Date();
  const dryRun = Boolean(opts.dryRun);
  const threshold = await readWinnerThreshold();
  const candidates = await findWinnerCandidates(threshold, now);
  const result: WinnerResult = { threshold, considered: candidates.length, dryRun, items: [] };
  const catalog: TranslatorRow[] = await prisma.translator.findMany({
    where: { archivedAt: null }, select: { id: true, name: true, slug: true, isActive: true }, take: 5001,
  });
  if (catalog.length > 5000) throw Error("WINNER_CATALOG_TOO_LARGE");

  // Pinterest allows only 16 API calls/24h across Growth: bound our share per run.
  let requests = 0;
  const maxRequests = opts.maxPinterestRequests ?? 6;
  for (const c of candidates) {
    const base = { pinterestPinId: c.pinterestPinId, title: c.title, account: c.accountName,
      impressions: c.impressions, saves: c.saves, outboundClicks: c.outboundClicks };
    try {
      const prior = await ledgerFind(c.pinterestPinId);
      if (prior?.status === "LINK_SWAPPED" || prior?.status === "SKIPPED_ALREADY_SWAPPED") {
        result.items.push({ ...base, outcome: "ALREADY_DONE", translatorSlug: prior.translatorSlug }); continue;
      }
      if (prior?.status === "NEEDS_MANUAL_LINK") {
        // Notify-only mode never retries; with auto edit, retry at most once a day (2 requests), never spam.
        const checked = typeof prior.manualCheckedAt === "string" ? Date.parse(prior.manualCheckedAt) : 0;
        if (!deps.autoEditLink || now.getTime() - checked < 24 * 3_600_000) {
          result.items.push({ ...base, outcome: "NEEDS_MANUAL_LINK", translatorSlug: prior.translatorSlug }); continue;
        }
      }
      if (!isAnythingTranslateUrl(c.destinationUrl) || isOwnTranslatorUrl(c.destinationUrl)) {
        result.items.push({ ...base, outcome: "SKIPPED_ALREADY_SWAPPED" }); continue;
      }
      const key = conceptKeyFor(c.conceptTitle ?? c.title, c.conceptSourceUrl ?? c.destinationUrl);
      const evidence: Prisma.InputJsonObject = {
        winnerSwap: true, sourcePinterestPinId: c.pinterestPinId, sourcePinTestId: c.pinTestId,
        sourceConceptId: c.conceptId, sourceUrl: c.conceptSourceUrl ?? c.destinationUrl,
        impressions: c.impressions, saves: c.saves, outboundClicks: c.outboundClicks,
        threshold, windowDays: WINNER_WINDOW_DAYS, detector: "daily-pin-metrics-v1", copiedSourceContent: false,
      };
      const match = matchExistingTranslator(key, catalog);
      if (dryRun) {
        result.items.push({ ...base, translatorSlug: match?.slug ?? null,
          outcome: match?.isActive ? "DRY_RUN_WOULD_SWAP" : "DRY_RUN_WOULD_PREPARE",
          detail: match ? (match.isActive ? "existing active translator" : "existing draft translator") : "translator would be created" });
        continue;
      }
      const ledger = await ledgerUpsert(c.pinterestPinId, {
        accountId: c.accountId, conceptId: c.conceptId,
        conceptKey: key, sourceUrl: (c.conceptSourceUrl ?? c.destinationUrl).slice(0, 512),
        title: c.title?.slice(0, 200) ?? null, impressions: c.impressions, saves: c.saves,
        outboundClicks: c.outboundClicks, windowDays: WINNER_WINDOW_DAYS, threshold, evidence,
      }, { impressions: c.impressions, saves: c.saves, outboundClicks: c.outboundClicks, threshold });

      let translator: TranslatorRow | null = match;
      if (!translator) {
        const conversion = await ensureConversion(c, key, evidence);
        let decisionStatus: string | null = null;
        if (conversion?.translatorId) {
          translator = await prisma.translator.findUnique({
            where: { id: conversion.translatorId }, select: { id: true, name: true, slug: true, isActive: true } });
        } else if (conversion?.decisionId) {
          const decision = await prisma.growthDecision.findUnique({ where: { id: conversion.decisionId }, select: { translatorId: true, status: true } });
          decisionStatus = decision?.status ?? null;
          if (decision?.translatorId) translator = await prisma.translator.findUnique({
            where: { id: decision.translatorId }, select: { id: true, name: true, slug: true, isActive: true } });
        }
        await ledgerUpdate(ledger.id, { conversionId: conversion?.id ?? null,
            status: translator ? "TRANSLATOR_READY" : "CONVERSION_PREPARED",
            lastErrorCode: conversion ? null : "NO_TRACKED_CONCEPT" });
        if (!translator && decisionStatus === "FAILED_TERMINAL" && !ledger.failureNotifiedAt) {
          // Never fail silently: the owner learns the same morning that this winner needs attention.
          const sent = await deps.notify(
            `SayTwist winner Pin needs attention: "${(c.title || key).slice(0, 80)}" (${c.accountName ?? "account"}) reached ` +
            `${c.impressions} impressions, but the translator could not be created automatically (quality check failed).`).catch(() => false);
          if (sent) await ledgerUpdate(ledger.id, { failureNotifiedAt: now.toISOString(), lastErrorCode: "TRANSLATOR_CREATION_FAILED" });
        }
        if (!translator) {
          result.items.push({ ...base, outcome: "PREPARED_WAITING_FOR_TRANSLATOR",
            detail: conversion ? "translator creation handed to the budgeted executor" : "no tracked source concept" });
          continue;
        }
      }

      if (!translator.isActive && deps.activateTranslator) {
        translator.isActive = await deps.activateTranslator(translator.id);
      }
      if (!translator.isActive) {
        const why = deps.activationBlockReason?.(translator.id) ?? null;
        await ledgerUpdate(ledger.id, {
          translatorId: translator.id, translatorSlug: translator.slug, status: "TRANSLATOR_READY",
          lastErrorCode: "TRANSLATOR_NOT_ACTIVE", ...(why ? { lastErrorDetail: why.slice(0, 300) } : {}) });
        if (!ledger.activationBlockedNotifiedAt) {
          // Never wait silently: a winner translator that cannot go live needs the owner now.
          const sent = await deps.notify(
            `SayTwist winner Pin needs attention: translator "${translator.slug}" was created for "${(c.title || key).slice(0, 80)}" ` +
            `(${c.accountName ?? "account"}, ${c.impressions} impressions) but cannot go live yet: ${why ?? "activation checks failed"}.`).catch(() => false);
          if (sent) await ledgerUpdate(ledger.id, { activationBlockedNotifiedAt: now.toISOString() });
        }
        result.items.push({ ...base, outcome: "WAITING_FOR_ACTIVATION", translatorSlug: translator.slug }); continue;
      }

      const link = translatorPinUrl(translator.slug);
      if (!deps.autoEditLink) {
        // No Pinterest call at all: the owner changes the Pin link by hand.
        const sent = await deps.notify(
          `SayTwist winner Pin ready to swap\n` +
          `Account: ${c.accountName ?? "unknown"}\n` +
          `Pin: "${(c.title || key).slice(0, 80)}" (${c.impressions} impressions)\n` +
          `Pin link: https://www.pinterest.com/pin/${c.pinterestPinId}/\n` +
          `New translator link to paste: ${link}`).catch(() => false);
        if (sent) {
          await ledgerUpdate(ledger.id, { translatorId: translator.id, translatorSlug: translator.slug,
            status: "NEEDS_MANUAL_LINK", lastErrorCode: null, newDestinationUrl: link,
            manualCheckedAt: now.toISOString(), notifiedAt: now.toISOString() });
          result.items.push({ ...base, outcome: "NEEDS_MANUAL_LINK", translatorSlug: translator.slug, detail: link });
          await deps.onTranslatorLive?.({ id: translator.id, slug: translator.slug, name: translator.name }).catch(() => undefined);
        } else {
          await ledgerUpdate(ledger.id, { translatorId: translator.id, translatorSlug: translator.slug,
            status: "TRANSLATOR_READY", lastErrorCode: "NOTIFY_FAILED" });
          result.items.push({ ...base, outcome: "WAITING_FOR_ACTIVATION", translatorSlug: translator.slug, detail: "NOTIFY_FAILED_WILL_RETRY" });
        }
        continue;
      }
      if (requests + 2 > maxRequests) {
        result.items.push({ ...base, outcome: "WAITING_FOR_ACTIVATION", translatorSlug: translator.slug, detail: "DEFERRED_PINTEREST_BUDGET" });
        continue;
      }
      requests += 2;
      if (deps.readPinLink) {
        const live = await deps.readPinLink({ accountId: c.accountId, pinterestPinId: c.pinterestPinId }).catch(() => null);
        if (isOwnTranslatorUrl(live)) {
          // Already swapped (for example by hand): record it and never touch it again.
          await prisma.$transaction(async tx => {
            await tx.growthPinterestPin.update({ where: { id: c.pinRowId }, data: { destinationUrl: live } });
            await ledgerUpdate(ledger.id, {
              status: "SKIPPED_ALREADY_SWAPPED", translatorId: translator.id, translatorSlug: translator.slug,
              newDestinationUrl: live, lastErrorCode: null }, tx);
          });
          result.items.push({ ...base, outcome: "SKIPPED_ALREADY_SWAPPED", translatorSlug: translator.slug,
            detail: "live link already points to our translator" });
          continue;
        }
      }
      // Atomic claim so two runners can never PATCH the same Pin concurrently.
      const claimed = await ledgerClaim(ledger.id,
        { status: "SWAPPING", translatorId: translator.id, translatorSlug: translator.slug, newDestinationUrl: link },
        ["LINK_SWAPPED", "SWAPPING"]);
      if (!claimed) { result.items.push({ ...base, outcome: "ALREADY_DONE" }); continue; }
      let manualLink = false;
      try {
        await deps.updatePinLink({ accountId: c.accountId, pinterestPinId: c.pinterestPinId, link });
      } catch (error) {
        if (error instanceof Error && (error as { code?: unknown }).code === "PINTEREST_RESTRICTED_FEATURE") {
          // The app lacks Pinterest's pin_edit permission: not an error to retry hourly.
          manualLink = true;
          await ledgerUpdate(ledger.id, { status: "NEEDS_MANUAL_LINK", lastErrorCode: "PIN_EDIT_NOT_GRANTED",
            newDestinationUrl: link, manualCheckedAt: now.toISOString() });
          if (prior?.status !== "NEEDS_MANUAL_LINK") {
            const sent = await deps.notify(
              `SayTwist winner Pin: "${(c.title || key).slice(0, 80)}" (${c.accountName ?? "account"}) reached ${c.impressions} impressions ` +
              `and its translator is live. Pinterest has not given our app permission to edit Pin links (pin_edit), ` +
              `so please change this Pin's link yourself to: ${link}`).catch(() => false);
            if (sent) await ledgerUpdate(ledger.id, { notifiedAt: now.toISOString() });
          }
        } else {
        await ledgerUpdate(ledger.id, {
          status: "TRANSLATOR_READY", lastErrorCode: (error instanceof Error ? error.name : "SWAP_FAILED").slice(0, 64),
          lastErrorDetail: safeDetail(error) });
        throw error;
        }
      }
      if (manualLink) {
        result.items.push({ ...base, outcome: "NEEDS_MANUAL_LINK", translatorSlug: translator.slug, detail: link }); continue;
      }
      await prisma.$transaction(async tx => {
        await tx.growthPinterestPin.update({ where: { id: c.pinRowId }, data: { destinationUrl: link } });
        await ledgerUpdate(ledger.id, { status: "LINK_SWAPPED", linkSwappedAt: now.toISOString(), lastErrorCode: null }, tx);
        await tx.growthActivity.create({ data: {
          actorKind: "SYSTEM", entityType: "GrowthWinnerSwap", entityId: ledger.id,
          action: "WINNER_TRANSLATOR_LINK_SWAPPED",
          correlationKey: "winner-swap:" + c.pinterestPinId,
          summary: { pinterestPinId: c.pinterestPinId, translatorSlug: translator.slug, link,
            impressions: c.impressions, threshold } } });
      });
      const sent = await deps.notify(
        `SayTwist winner Pin: "${(c.title || key).slice(0, 80)}" (${c.accountName ?? "account"}) reached ` +
        `${c.impressions} impressions. Translator ready and the Pin link now points to ${link}`).catch(() => false);
      if (sent) await ledgerUpdate(ledger.id, { notifiedAt: now.toISOString() });
      result.items.push({ ...base, outcome: "SWAPPED", translatorSlug: translator.slug });
      await deps.onTranslatorLive?.({ id: translator.id, slug: translator.slug, name: translator.name }).catch(() => undefined);
    } catch (error) {
      const detail = safeDetail(error);
      result.items.push({ ...base, outcome: "FAILED", detail });
      if (!dryRun) {
        // Never fail silently: tell the owner (at most every 6 hours per Pin) why the link was not swapped.
        try {
          const row = await ledgerFind(c.pinterestPinId);
          const last = typeof row?.swapFailureNotifiedAt === "string" ? Date.parse(row.swapFailureNotifiedAt) : 0;
          if (row && row.translatorSlug && now.getTime() - last > 6 * 3_600_000) {
            const sent = await deps.notify(
              `SayTwist winner Pin: translator "${row.translatorSlug}" is live but the Pin link could not be changed: ${detail}`).catch(() => false);
            if (sent) await ledgerUpdate(row.id, { swapFailureNotifiedAt: now.toISOString(), lastErrorDetail: detail });
          }
        } catch { /* notification is best effort */ }
      }
    }
  }
  return result;
}
