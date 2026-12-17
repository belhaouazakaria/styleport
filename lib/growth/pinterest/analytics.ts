import { createHash, randomUUID } from "node:crypto";

import {
  GrowthActivityActorKind,
  GrowthJobStatus,
  GrowthJobType,
  GrowthPinterestAnalyticsStatus,
  Prisma,
} from "@prisma/client";

import { recordGrowthActivity } from "@/lib/growth/activity";
import { enqueueGrowthJob } from "@/lib/growth/jobs";
import {
  defaultBackfillRange,
  defaultRefreshRange,
  metricCount,
  PINTEREST_INVENTORY_REQUESTS_PER_JOB,
  PINTEREST_PIN_REQUESTS_PER_JOB,
} from "@/lib/growth/pinterest/analytics-contract";
import {
  getPinterestAccountAnalytics,
  getPinterestPinAnalytics,
  getPinterestPinsPage,
  getPinterestTopPinsAnalytics,
  type PinterestRateLimitMetadata,
} from "@/lib/growth/pinterest/api";
import { extractPinterestPreviewImageUrl, pinterestPublishedAt } from "@/lib/growth/pinterest/pin-media";
import {
  isOwnedPinterestDestination,
  isPinterestInventoryFresh,
  reconcilePinterestAnalyticsProgress,
  reclassifyPinterestPins,
} from "@/lib/growth/pinterest/relevance";
import { toSafeGrowthError } from "@/lib/growth/safe-data";
import { getGrowthSettings } from "@/lib/growth/settings";
import { prisma } from "@/lib/prisma";
import { recordUnavailablePinterestAnalytics } from "./analytics-access";
import { PinterestPinAnalyticsUnavailableError, PinterestPinGoneError } from "./api";
import { PinterestGlobalBudgetBlocked } from "./global-budget";

function continuationKey(parts: string[]) {
  const digest = createHash("sha256").update(parts.join(":"), "utf8").digest("hex").slice(0, 24);
  return `pinterest:analytics:continue:${digest}`;
}

export function lowPinterestRateLimit(metadata: PinterestRateLimitMetadata) {
  const remaining = Number(metadata.remaining);
  return Number.isFinite(remaining) && remaining <= 5;
}

export function pinterestRateLimitData(metadata: PinterestRateLimitMetadata, now = new Date()) {
  return {
    lastRateLimitLimit: metadata.limit?.slice(0, 191) || null,
    lastRateLimitRemaining: metadata.remaining?.slice(0, 191) || null,
    lastRateLimitReset: metadata.reset?.slice(0, 191) || null,
    rateLimitObservedAt: now,
  };
}

function blockDailyMetrics(data: Record<string, { daily_metrics: Array<{ date: string; data_status: string; metrics: Record<string, number> }> }>) {
  return data.all?.daily_metrics || [];
}

function assertRowsInRange(rows: Array<{ date: string }>, startDate: string, endDate: string) {
  if (rows.some((row) => row.date < startDate || row.date > endDate)) {
    throw new Error("Pinterest returned a daily metric outside the requested date range.");
  }
}

export async function upsertPinterestPinMetricRows(
  tx: Prisma.TransactionClient,
  pinId: string,
  rows: ReturnType<typeof blockDailyMetrics>,
  fetchedAt: Date,
) {
  for (const row of rows) {
    metricCount(row.metrics, "IMPRESSION");
    const value = (name: "IMPRESSION" | "SAVE" | "PIN_CLICK" | "OUTBOUND_CLICK") =>
      Object.prototype.hasOwnProperty.call(row.metrics, name)
        ? metricCount(row.metrics, name)
        : null;
    const values = {
      impressions: value("IMPRESSION"),
      saves: value("SAVE"),
      pinClicks: value("PIN_CLICK"),
      outboundClicks: value("OUTBOUND_CLICK"),
      dataStatus: row.data_status,
      fetchedAt,
    };
    if (
      row.data_status === "READY" &&
      Object.values(values).some((metric) => metric === null)
    ) {
      throw new Error("Pinterest returned READY Pin analytics without every requested metric.");
    }
    const metricDate = new Date(`${row.date}T00:00:00.000Z`);
    await tx.growthPinterestPinMetricDaily.upsert({
      where: { pinId_metricDate: { pinId, metricDate } },
      create: { pinId, metricDate, ...values },
      update: values,
    });
  }
}

export async function enqueuePinterestAnalyticsSync(accountId: string, now = new Date()) {
  const [current, settings] = await Promise.all([
    prisma.growthPinterestAnalyticsState.findUnique({ where: { accountId } }),
    getGrowthSettings(),
  ]);
  await reclassifyPinterestPins(accountId, settings.ownedDomains);
  const range = current?.backfillCompletedAt ? defaultRefreshRange(now) : defaultBackfillRange(now);
  const runStartedAt = now.toISOString();
  const bucket = Math.floor(now.getTime() / 60_000);
  await prisma.growthPinterestAnalyticsState.upsert({
    where: { accountId },
    create: {
      accountId,
      status: GrowthPinterestAnalyticsStatus.BACKFILLING,
      backfillStartDate: new Date(`${range.startDate}T00:00:00.000Z`),
      backfillEndDate: new Date(`${range.endDate}T00:00:00.000Z`),
      backfillStartedAt: now,
      lastAttemptAt: now,
    },
    update: {
      status: current?.backfillCompletedAt ? GrowthPinterestAnalyticsStatus.PARTIAL : GrowthPinterestAnalyticsStatus.BACKFILLING,
      backfillStartDate: new Date(`${range.startDate}T00:00:00.000Z`),
      backfillEndDate: new Date(`${range.endDate}T00:00:00.000Z`),
      backfillStartedAt: current?.backfillCompletedAt ? current.backfillStartedAt : (current?.backfillStartedAt || now),
      lastAttemptAt: now,
      lastError: null,
    },
  });
  const payload = { accountId, ...range, runStartedAt };
  const inventoryFresh = current?.status !== GrowthPinterestAnalyticsStatus.PARTIAL &&
    !current?.inventoryStartedAt && !current?.inventoryBookmark &&
    isPinterestInventoryFresh(current?.lastInventorySyncAt, now);
  const account = await enqueueGrowthJob({
    type: GrowthJobType.PINTEREST_ACCOUNT_ANALYTICS_SYNC,
    idempotencyKey: `pinterest:account-analytics:${accountId}:${bucket}`,
    payload,
  });
  if (inventoryFresh) {
    const existingPinJob = await prisma.growthJob.findFirst({
      where: {
        type: GrowthJobType.PINTEREST_PIN_ANALYTICS_SYNC,
        status: { in: [GrowthJobStatus.PENDING, GrowthJobStatus.CLAIMED, GrowthJobStatus.RUNNING, GrowthJobStatus.FAILED_RETRYABLE] },
        payload: { path: ["accountId"], equals: accountId },
      },
      orderBy: { createdAt: "asc" },
    });
    const pin = existingPinJob
      ? { job: existingPinJob, created: false as const }
      : await enqueueGrowthJob({
        type: GrowthJobType.PINTEREST_PIN_ANALYTICS_SYNC,
        idempotencyKey: continuationKey([accountId, runStartedAt, "pins", "0"]),
        payload: { ...payload, batch: 0, relevancePrepared: true },
      });
    return { account, inventory: null, pin, inventorySkipped: true, range };
  }
  const inventory = await enqueueGrowthJob({
    type: GrowthJobType.PINTEREST_PIN_INVENTORY_SYNC,
    idempotencyKey: `pinterest:pin-inventory:${accountId}:${bucket}`,
    payload,
  });
  return { account, inventory, pin: null, inventorySkipped: false, range };
}

type InventoryPin = Parameters<typeof extractPinterestPreviewImageUrl>[0];

function postgresUtcTimestamp(value: Date | null) {
  return value
    ? Prisma.sql`${value.toISOString().slice(0, -1)}::timestamp(3)`
    : Prisma.sql`NULL`;
}

async function bulkUpsertPinterestPins(params: {
  accountId: string;
  pins: InventoryPin[];
  boardIds: Map<string, string>;
  ownedDomains: readonly string[];
  syncedAt: Date;
}) {
  if (!params.pins.length) return 0;
  const rows = params.pins.map((pin) => {
    const publishedAt = pinterestPublishedAt(pin.created_at);
    return Prisma.sql`(
      ${randomUUID()}, ${pin.id}, ${params.accountId},
      ${pin.board_id ? params.boardIds.get(pin.board_id) || null : null}, ${pin.board_id ?? null},
      ${pin.title ?? null}, ${pin.description ?? null}, ${pin.link ?? null},
      ${pin.creative_type ?? null}, ${pin.media?.media_type ?? null},
      ${extractPinterestPreviewImageUrl(pin)}, ${postgresUtcTimestamp(publishedAt)},
      ${isOwnedPinterestDestination(pin.link, params.ownedDomains)}, true,
      ${postgresUtcTimestamp(params.syncedAt)}, ${postgresUtcTimestamp(params.syncedAt)},
      ${postgresUtcTimestamp(params.syncedAt)}, ${postgresUtcTimestamp(params.syncedAt)}
    )`;
  });
  return prisma.$executeRaw(Prisma.sql`
    INSERT INTO "GrowthPinterestPin" (
      "id", "pinterestPinId", "accountId", "boardId", "pinterestBoardId",
      "title", "description", "destinationUrl", "creativeType", "mediaType",
      "previewImageUrl", "publishedAt", "analyticsEligible", "isActive",
      "lastSeenAt", "lastSyncedAt", "createdAt", "updatedAt"
    ) VALUES ${Prisma.join(rows)}
    ON CONFLICT ("pinterestPinId") DO UPDATE SET
      "accountId" = EXCLUDED."accountId",
      "boardId" = EXCLUDED."boardId",
      "pinterestBoardId" = EXCLUDED."pinterestBoardId",
      "title" = EXCLUDED."title",
      "description" = EXCLUDED."description",
      "destinationUrl" = EXCLUDED."destinationUrl",
      "creativeType" = EXCLUDED."creativeType",
      "mediaType" = EXCLUDED."mediaType",
      "previewImageUrl" = EXCLUDED."previewImageUrl",
      "publishedAt" = EXCLUDED."publishedAt",
      "analyticsEligible" = EXCLUDED."analyticsEligible",
      "isActive" = true,
      "lastSeenAt" = EXCLUDED."lastSeenAt",
      "lastSyncedAt" = EXCLUDED."lastSyncedAt",
      "updatedAt" = EXCLUDED."updatedAt"
  `);
}

export async function syncPinterestPinInventory(params: {
  accountId: string; startDate: string; endDate: string; runStartedAt: string; fetchImpl?: typeof fetch;
  maintenanceBounded?: boolean;
}) {
  const now = new Date();
  const state = await prisma.growthPinterestAnalyticsState.upsert({
    where: { accountId: params.accountId },
    create: { accountId: params.accountId, status: GrowthPinterestAnalyticsStatus.BACKFILLING, inventoryStartedAt: now, lastAttemptAt: now },
    update: { lastAttemptAt: now },
  });
  const startedAt = state.inventoryStartedAt || now;
  let bookmark = state.inventoryBookmark || undefined;
  let pageCount = state.inventoryPageCount;
  let pinCount = state.inventoryPinCount;
  const seen = new Set(state.inventorySeenBookmarks);
  let lastRateLimit: PinterestRateLimitMetadata = { limit: null, remaining: null, reset: null };
  const settings = await getGrowthSettings();

  try {
    for (let request = 0; request < (params.maintenanceBounded ? 1 : PINTEREST_INVENTORY_REQUESTS_PER_JOB); request += 1) {
      const response = await getPinterestPinsPage(params.accountId, bookmark, params.fetchImpl);
      lastRateLimit = response.rateLimit;
      pageCount += 1;
      pinCount += response.data.items.length;
      // No arbitrary account-history ceiling: carry the provider cursor across
      // bounded three-request invocations until the API returns no bookmark.
      // Fail on unsafe counters, never truncate the inventory silently.
      if (!Number.isSafeInteger(pageCount) || !Number.isSafeInteger(pinCount)) {
        throw new Error("Pinterest inventory counters exceeded safe integer precision.");
      }
      const syncedAt = new Date();
      const pinterestBoardIds = [...new Set(response.data.items.map((pin) => pin.board_id).filter((id): id is string => Boolean(id)))];
      const resolvedBoards = pinterestBoardIds.length ? await prisma.growthPinterestBoard.findMany({
        where: { accountId: params.accountId, pinterestBoardId: { in: pinterestBoardIds } },
        select: { id: true, pinterestBoardId: true },
      }) : [];
      const boardIds = new Map(resolvedBoards.map((board) => [board.pinterestBoardId, board.id]));
      await bulkUpsertPinterestPins({
        accountId: params.accountId,
        pins: response.data.items,
        boardIds,
        ownedDomains: settings.ownedDomains,
        syncedAt,
      });
      const next = response.data.bookmark || undefined;
      if (!next) {
        const completedAt = new Date();
        const activePins = await prisma.$transaction(async (tx) => {
          await tx.growthPinterestPin.updateMany({
            where: { accountId: params.accountId, lastSeenAt: { lt: startedAt } },
            data: { isActive: false },
          });
          const count = await tx.growthPinterestPin.count({ where: { accountId: params.accountId, isActive: true } });
          const progress = await reconcilePinterestAnalyticsProgress(params.accountId, tx);
          await tx.growthPinterestAnalyticsState.update({
            where: { accountId: params.accountId },
            data: {
              inventoryBookmark: null, inventoryStartedAt: null, inventoryPageCount: 0,
              inventoryPinCount: 0, inventorySeenBookmarks: [], lastInventorySyncAt: completedAt,
              lastSuccessfulSyncAt: completedAt,
              backfillPinsTotal: progress.total, backfillPinsProcessed: progress.processed,
              ...pinterestRateLimitData(lastRateLimit, completedAt),
            },
          });
          return count;
        });
        if (!params.maintenanceBounded) await enqueueGrowthJob({
          type: GrowthJobType.PINTEREST_PIN_ANALYTICS_SYNC,
          idempotencyKey: continuationKey([params.accountId, params.runStartedAt, "pins", "0"]),
          payload: {
            accountId: params.accountId, startDate: params.startDate, endDate: params.endDate,
            runStartedAt: params.runStartedAt, batch: 0, relevancePrepared: true,
          },
        });
        return { complete: true, pages: pageCount, pins: activePins };
      }
      if (seen.has(next)) throw new Error("Pinterest Pin inventory repeated a bookmark.");
      seen.add(next);
      bookmark = next;
      await prisma.growthPinterestAnalyticsState.update({
        where: { accountId: params.accountId },
        data: {
          inventoryBookmark: bookmark, inventoryStartedAt: startedAt, inventoryPageCount: pageCount,
          inventoryPinCount: pinCount, inventorySeenBookmarks: [...seen],
          ...pinterestRateLimitData(lastRateLimit),
        },
      });
      if (lowPinterestRateLimit(lastRateLimit)) break;
    }
    if (!params.maintenanceBounded) await enqueueGrowthJob({
      type: GrowthJobType.PINTEREST_PIN_INVENTORY_SYNC,
      idempotencyKey: continuationKey([params.accountId, params.runStartedAt, "inventory", String(pageCount), bookmark || "end"]),
      payload: { accountId: params.accountId, startDate: params.startDate, endDate: params.endDate, runStartedAt: params.runStartedAt },
    });
    return { complete: false, pages: pageCount, pins: pinCount };
  } catch (error) {
    await markAnalyticsFailure(params.accountId, error, GrowthPinterestAnalyticsStatus.PARTIAL);
    throw error;
  }
}

export async function syncPinterestAccountAnalytics(params: {
  accountId: string; startDate: string; endDate: string; includeTopPins?: boolean; fetchImpl?: typeof fetch;
}) {
  try {
    const accountResponse = await getPinterestAccountAnalytics(params);
    const rows = blockDailyMetrics(accountResponse.data);
    assertRowsInRange(rows, params.startDate, params.endDate);
    const fetchedAt = new Date();
    await prisma.$transaction(async (tx) => {
      for (const row of rows) {
        const values = {
          impressions: metricCount(row.metrics, "IMPRESSION"), saves: metricCount(row.metrics, "SAVE"),
          pinClicks: metricCount(row.metrics, "PIN_CLICK"), outboundClicks: metricCount(row.metrics, "OUTBOUND_CLICK"),
          engagements: metricCount(row.metrics, "ENGAGEMENT"), dataStatus: row.data_status, fetchedAt,
        };
        await tx.growthPinterestAccountMetricDaily.upsert({
          where: { accountId_metricDate: { accountId: params.accountId, metricDate: new Date(`${row.date}T00:00:00.000Z`) } },
          create: { accountId: params.accountId, metricDate: new Date(`${row.date}T00:00:00.000Z`), ...values },
          update: values,
        });
      }
    });

    let topCount = 0;
    let finalRateLimit = accountResponse.rateLimit;
    if (params.includeTopPins !== false && !lowPinterestRateLimit(accountResponse.rateLimit)) {
      const topResponse = await getPinterestTopPinsAnalytics(params);
      finalRateLimit = topResponse.rateLimit;
      topCount = topResponse.data.pins.length;
      await prisma.$transaction(async (tx) => {
        for (const top of topResponse.data.pins) {
          const values = {
            analyticsPriorityAt: fetchedAt,
            summaryStartDate: new Date(`${params.startDate}T00:00:00.000Z`),
            summaryEndDate: new Date(`${params.endDate}T00:00:00.000Z`),
            summaryFetchedAt: fetchedAt,
            summaryImpressions: metricCount(top.metrics, "IMPRESSION"),
            summarySaves: metricCount(top.metrics, "SAVE"),
            summaryPinClicks: metricCount(top.metrics, "PIN_CLICK"),
            summaryOutboundClicks: metricCount(top.metrics, "OUTBOUND_CLICK"),
          };
          await tx.growthPinterestPin.upsert({
            where: { pinterestPinId: top.pin_id },
            create: {
              pinterestPinId: top.pin_id, accountId: params.accountId, isActive: true,
              lastSeenAt: fetchedAt, lastSyncedAt: fetchedAt, ...values,
            },
            update: values,
          });
        }
      });
    }
    const state = await prisma.growthPinterestAnalyticsState.findUnique({ where: { accountId: params.accountId } });
    await prisma.growthPinterestAnalyticsState.update({
      where: { accountId: params.accountId },
      data: { status: state?.inventoryBookmark || state?.inventoryStartedAt || !state?.backfillCompletedAt
          ? GrowthPinterestAnalyticsStatus.PARTIAL : GrowthPinterestAnalyticsStatus.FRESH,
        lastAccountAnalyticsSyncAt: fetchedAt, lastSuccessfulSyncAt: fetchedAt, lastError: null, ...pinterestRateLimitData(finalRateLimit, fetchedAt) },
    });
    await recordGrowthActivity({
      actorKind: GrowthActivityActorKind.WORKER, entityType: "GrowthPinterestAccount", entityId: params.accountId,
      action: "PINTEREST_ACCOUNT_ANALYTICS_SYNC_COMPLETED", summary: { dailyRows: rows.length, topPins: topCount, startDate: params.startDate, endDate: params.endDate },
    });
    await reconcilePinterestAnalyticsProgress(params.accountId);
    return { dailyRows: rows.length, topPins: topCount };
  } catch (error) {
    await markAnalyticsFailure(params.accountId, error);
    throw error;
  }
}

const MAINTENANCE_PIN_PACE_MS = 1_500;
const MAINTENANCE_QUOTA_FLOOR = 15;

/** Milliseconds to wait for Pinterest's per-minute window to reset, or null
 * when the quota is healthy (or the metadata is unusable). Batched maintenance
 * only; the shared transport freezes all Pinterest calls once <= 5 remain. */
export function maintenanceQuotaWaitMs(batched: boolean, meta: PinterestRateLimitMetadata) {
  if (!batched) return null;
  if (!meta.remaining || !meta.reset) return null;
  const remaining = Number(meta.remaining);
  const reset = Number(meta.reset);
  if (!Number.isFinite(remaining) || !Number.isFinite(reset)) return null;
  if (remaining > MAINTENANCE_QUOTA_FLOOR || reset < 0 || reset > 90) return null;
  return (reset + 1) * 1000;
}

export async function syncPinterestPinAnalytics(params: {
  accountId: string; startDate: string; endDate: string; runStartedAt: string;
  batch: number; relevancePrepared?: boolean; fetchImpl?: typeof fetch;
  maintenanceBounded?: boolean;
  /** Bounded maintenance only: how many Pins to read in this call (default 1). */
  maxPins?: number;
  /** Bounded maintenance only: refresh every Pin not synced since this ISO time,
   * including accounts whose initial backfill is still incomplete. */
  dueBefore?: string;
  /** Bounded maintenance only: epoch ms after which no further Pin is read. */
  deadlineAt?: number;
}) {
  const cutoff = new Date(params.runStartedAt);
  try {
    const analyticsState = await prisma.growthPinterestAnalyticsState.findUniqueOrThrow({ where: { accountId: params.accountId } });
    if (!params.relevancePrepared) {
      const settings = await getGrowthSettings();
      await reclassifyPinterestPins(params.accountId, settings.ownedDomains);
    }
    const isInitialBackfill = !analyticsState.backfillCompletedAt;
    const analyticsDue = params.dueBefore
      ? { OR: [{ lastAnalyticsSyncAt: null }, { lastAnalyticsSyncAt: { lt: new Date(params.dueBefore) } }] }
      : isInitialBackfill
      ? { lastAnalyticsSyncAt: null }
      : { OR: [{ lastAnalyticsSyncAt: null }, { lastAnalyticsSyncAt: { lt: cutoff } }] };
    const pins = await prisma.growthPinterestPin.findMany({
      where: { accountId: params.accountId, isActive: true, analyticsEligible: true, ...analyticsDue },
      orderBy: params.maintenanceBounded
        ? [{ lastAnalyticsSyncAt: { sort: "asc", nulls: "first" } } as const,
           { analyticsPriorityAt: { sort: "desc", nulls: "last" } } as const]
        : [{ analyticsPriorityAt: { sort: "desc", nulls: "last" } } as const,
           { lastAnalyticsSyncAt: { sort: "asc", nulls: "first" } } as const,
           { publishedAt: "desc" } as const],
      take: params.maintenanceBounded ? Math.max(1, Math.min(params.maxPins ?? 1, 200)) : PINTEREST_PIN_REQUESTS_PER_JOB,
      select: { id: true, pinterestPinId: true },
    });
    const maintenancePaceMs = params.maintenanceBounded && (params.maxPins ?? 1) > 1 ? MAINTENANCE_PIN_PACE_MS : 0;
    let skipped = 0;
    let quotaWait = 0;
    let processed = 0;
    let lastRateLimit: PinterestRateLimitMetadata = { limit: null, remaining: null, reset: null };
    for (const pin of pins) {
      if (params.deadlineAt && Date.now() > params.deadlineAt) break;
      // Pinterest allows 60 analytics reads a minute per user and the shared
      // transport opens a 60-minute global cooldown (which also blocks the
      // publisher) once fewer than 6 remain. Batched maintenance therefore
      // paces itself at ~40 reads a minute.
      if (maintenancePaceMs > 0 && processed + skipped > 0) await new Promise(r => setTimeout(r, maintenancePaceMs));
      let response: Awaited<ReturnType<typeof getPinterestPinAnalytics>>;
      try { response = await getPinterestPinAnalytics({ ...params, pinterestPinId: pin.pinterestPinId }); }
      catch (error) {
        if (!(error instanceof PinterestPinAnalyticsUnavailableError)) throw error;
        await recordUnavailablePinterestAnalytics(params.accountId, pin.id, { gone: error instanceof PinterestPinGoneError });
        skipped += 1;
        continue;
      }
      lastRateLimit = response.rateLimit;
      // Quota-aware batching: when the minute's quota runs low, wait for the
      // window to reset instead of draining it, so the shared transport never
      // opens its 60-minute cooldown (which also blocks the publisher).
      const quotaWaitMs = maintenanceQuotaWaitMs(maintenancePaceMs > 0, lastRateLimit);
      if (quotaWaitMs !== null) quotaWait = quotaWaitMs;
      const rows = blockDailyMetrics(response.data);
      assertRowsInRange(rows, params.startDate, params.endDate);
      const fetchedAt = new Date();
      await prisma.$transaction(async (tx) => {
        await upsertPinterestPinMetricRows(tx, pin.id, rows, fetchedAt);
        const firstDetailedSync = await tx.growthPinterestPin.updateMany({
          where: { id: pin.id, lastAnalyticsSyncAt: null },
          data: { lastAnalyticsSyncAt: fetchedAt },
        });
        if (firstDetailedSync.count === 0) {
          await tx.growthPinterestPin.update({ where: { id: pin.id }, data: { lastAnalyticsSyncAt: fetchedAt } });
        }
        await tx.growthPinterestAnalyticsState.update({
          where: { accountId: params.accountId },
          data: {
            ...(firstDetailedSync.count === 1 ? { backfillPinsProcessed: { increment: 1 } } : {}),
            lastPinAnalyticsSyncAt: fetchedAt, lastSuccessfulSyncAt: fetchedAt,
            ...pinterestRateLimitData(lastRateLimit, fetchedAt),
          },
        });
      });
      processed += 1;
      if (lowPinterestRateLimit(lastRateLimit)) break;
      if (quotaWait > 0) {
        if (params.deadlineAt && Date.now() + quotaWait > params.deadlineAt) break;
        await new Promise(r => setTimeout(r, quotaWait));
        quotaWait = 0;
      }
    }
    await reconcilePinterestAnalyticsProgress(params.accountId);
    const remaining = await prisma.growthPinterestPin.count({
      where: { accountId: params.accountId, isActive: true, analyticsEligible: true, ...analyticsDue },
    });
    if (remaining > 0) {
      if (!params.maintenanceBounded) await enqueueGrowthJob({
        type: GrowthJobType.PINTEREST_PIN_ANALYTICS_SYNC,
        idempotencyKey: continuationKey([params.accountId, params.runStartedAt, "pins", String(params.batch + 1)]),
        payload: {
          accountId: params.accountId, startDate: params.startDate, endDate: params.endDate,
          runStartedAt: params.runStartedAt, batch: params.batch + 1, relevancePrepared: true,
        },
      });
    } else {
      const completedAt = new Date();
      const completedState = await prisma.growthPinterestAnalyticsState.findUniqueOrThrow({ where: { accountId: params.accountId } });
      const allComponentsCurrent = Boolean(
        isPinterestInventoryFresh(completedState.lastInventorySyncAt, cutoff) &&
        completedState.lastAccountAnalyticsSyncAt && completedState.lastAccountAnalyticsSyncAt >= cutoff,
      );
      await prisma.growthPinterestAnalyticsState.update({
        where: { accountId: params.accountId },
        data: {
          status: allComponentsCurrent ? GrowthPinterestAnalyticsStatus.FRESH : GrowthPinterestAnalyticsStatus.PARTIAL,
          ...(allComponentsCurrent ? { backfillCompletedAt: completedAt, lastError: null } : {}),
          lastSuccessfulSyncAt: completedAt,
        },
      });
    }
    return { processed, remaining, complete: remaining === 0 };
  } catch (error) {
    await markAnalyticsFailure(params.accountId, error, GrowthPinterestAnalyticsStatus.PARTIAL);
    throw error;
  }
}

async function markAnalyticsFailure(
  accountId: string,
  error: unknown,
  status: GrowthPinterestAnalyticsStatus = GrowthPinterestAnalyticsStatus.FAILED,
) {
  const message = toSafeGrowthError(error);
  const waiting = error instanceof PinterestGlobalBudgetBlocked &&
    ["GLOBAL_QUOTA_EXHAUSTED", "PROVIDER_COOLDOWN"].includes(error.code);
  if (waiting) status = GrowthPinterestAnalyticsStatus.PARTIAL;
  await prisma.growthPinterestAnalyticsState.upsert({
    where: { accountId },
    create: { accountId, status, lastAttemptAt: new Date(), lastError: message },
    update: { status, lastAttemptAt: new Date(), lastError: message },
  });
  await recordGrowthActivity({
    actorKind: GrowthActivityActorKind.WORKER, entityType: "GrowthPinterestAccount", entityId: accountId,
    action: waiting ? "PINTEREST_ANALYTICS_SYNC_DEFERRED" : "PINTEREST_ANALYTICS_SYNC_FAILED", summary: { error: message },
  });
}
