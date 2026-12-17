import { readFileSync } from "node:fs";
import os from "node:os";
import { GrowthActivityActorKind, GrowthJobType, GrowthPinterestApiEnvironment, GrowthPinterestConnectionStatus, Prisma } from "@prisma/client";
import { recordGrowthActivity } from "@/lib/growth/activity";
import { countBlockingGrowthJobs } from "@/lib/growth/operations/approved-publication-queue";
import { PinterestGlobalBudgetBlocked } from "@/lib/growth/pinterest/global-budget";
import { syncPinterestPinAnalytics, syncPinterestPinInventory } from "@/lib/growth/pinterest/analytics";
import { prisma } from "@/lib/prisma";
import { completedUtcAnalyticsWindow } from "./growth-daily-account-analytics";

const APP = "/home/saytwist/htdocs/saytwist.com";
const NODE = "/home/saytwist/.nvm/versions/node/v24.20.0/bin/node";
const HOURS = [10, 12, 14, 16, 18, 20, 22] as const;
const INVENTORY_AGE_MS = 24 * 60 * 60_000;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const HOURLY_RESERVE_LIMIT = 450;
const DAILY_RESERVE_LIMIT = 5000;
// Pin analytics needs one Pinterest GET per Pin. Seven slots of 75 cover ~525
// Pins a day, which is more than the ~480 eligible Pins, so every Pin of every
// account is refreshed daily (oldest first) and a missed slot is caught up by
// the next one. Observed gap-recovery volume was 400-670 GETs a day.
export const PIN_ANALYTICS_PER_SLOT = 75;
// The launcher kills a run after 180s; stop reading Pins well before that.
const PIN_ANALYTICS_MAX_MS = 120_000;
const PIN_ANALYTICS_REFRESH_AGE_MS = 20 * HOUR_MS;
export function assertPinMaintenanceRuntime(
  env: Record<string, string | undefined>, deployed: string,
  identity: { username: string; uid: number; cwd: string; node: string },
  now = new Date(),
) {
  const sha = env.EXPECTED_RELEASE || "";
  if (!/^[a-f0-9]{40}$/.test(sha) || sha !== deployed ||
      env.NODE_ENV !== "production" ||
      env.GROWTH_PIN_MAINTENANCE_ENTRYPOINT !== "true" ||
      env.GROWTH_PIN_MAINTENANCE_ENABLED !== "true" ||
      env.GROWTH_PIN_MAINTENANCE_APPROVAL !== "SAYTWIST_PIN_MAINTENANCE:" + sha ||
      env.GROWTH_PIN_MAINTENANCE_DAY !== now.toISOString().slice(0, 10) ||
      !HOURS.includes(now.getUTCHours() as typeof HOURS[number]) ||
      now.getUTCMinutes() < 45 || now.getUTCMinutes() >= 55) {
    throw Error("PIN_MAINTENANCE_RUNTIME_INVALID");
  }
  if (identity.username !== "saytwist" || identity.uid === 0 ||
      identity.cwd !== APP || identity.node !== NODE) {
    throw Error("PIN_MAINTENANCE_IDENTITY_INVALID");
  }
  for (const flag of ["GROWTH_WORKER_RUN_ENABLED", "GROWTH_DAILY_REPORT_SCHEDULE_ENABLED",
    "TELEGRAM_REPORTS_ENABLED", "GROWTH_ATTRIBUTION_COLLECTION_ENABLED",
    "GROWTH_AI_IMAGE_ENABLED", "GROWTH_DAILY_ANALYTICS_SCOPE"]) {
    if (env[flag] !== "false") throw Error("PIN_MAINTENANCE_UNSAFE_FLAGS");
  }
  if (env.GROWTH_ROLLOUT_MODE !== "OFF" ||
      env.GROWTH_PIN_MAINTENANCE_SCOPE !== "false" ||
      env.PINTEREST_API_ENVIRONMENT !== "production" ||
      env.APP_BASE_URL !== "https://saytwist.com") throw Error("PIN_MAINTENANCE_ENV_INVALID");
  let db: URL;
  try { db = new URL(env.DATABASE_URL || ""); }
  catch { throw Error("PIN_MAINTENANCE_DATABASE_INVALID"); }
  if (!["postgres:", "postgresql:"].includes(db.protocol) ||
      db.hostname !== "127.0.0.1" || db.port !== "5433" ||
      decodeURIComponent(db.pathname.slice(1)) !== "saytwist" ||
      db.searchParams.has("host") || !db.username) {
    throw Error("PIN_MAINTENANCE_DATABASE_INVALID");
  }
  return { sha, day: now.toISOString().slice(0, 10), hour: now.getUTCHours() };
}

export function chooseMaintenanceKind(state: {
  inventoryStartedAt: Date | null; inventoryBookmark: string | null;
  lastInventorySyncAt: Date | null;
}, eligible: number, now: Date) {
  if (state.inventoryStartedAt || state.inventoryBookmark ||
      !state.lastInventorySyncAt ||
      now.getTime() - state.lastInventorySyncAt.getTime() >= INVENTORY_AGE_MS) {
    return GrowthJobType.PINTEREST_PIN_INVENTORY_SYNC;
  }
  return eligible > 0 ? GrowthJobType.PINTEREST_PIN_ANALYTICS_SYNC : null;
}

/** Fail-closed, one scoped job per permitted UTC slot. No generic queue sweep.
 * Each slot makes at most one inventory GET plus PIN_ANALYTICS_PER_SLOT Pin
 * analytics GETs, leaving headroom for the publisher and account analytics under
 * the shared durable Pinterest transport budget.
 */
export async function runBoundedPinMaintenance(now = new Date()) {
  if (!Number.isFinite(now.getTime()) ||
      !HOURS.includes(now.getUTCHours() as typeof HOURS[number]) ||
      now.getUTCMinutes() < 45 || now.getUTCMinutes() >= 55) {
    throw Error("MAINTENANCE_WINDOW_INVALID");
  }
  const key = "growth-pin-maintenance-v1:" + now.toISOString().slice(0, 13).replace("T", ":");
  // A 7-day response cannot recover the 14-day observation requirement
  // on a Pin that has not been refreshed for weeks. A 28-day response
  // stays inside Pinterest's 90-day window without using additional GETs.
  const range = completedUtcAnalyticsWindow(now.toISOString().slice(0, 10), 28);
  const admission = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "GrowthSettings"
      WHERE "id" = 'global' FOR UPDATE`;
    const settings = await tx.growthSettings.findUnique({
      where: { id: "global" },
      select: { enabled: true, attributionEnabled: true, workerActivationExpiresAt: true },
    });
    if (!settings || settings.enabled || settings.attributionEnabled ||
        settings.workerActivationExpiresAt !== null ||
        await countBlockingGrowthJobs(tx) !== 0) {
      return { status: "SKIPPED_BUSY" as const };
    }
    // Several Pinterest accounts can be connected. Accounts that are not
    // ready are skipped so one expired token never blocks the others.
    const accounts = await tx.growthPinterestAccount.findMany({
      where: { apiEnvironment: GrowthPinterestApiEnvironment.PRODUCTION,
        connectionStatus: GrowthPinterestConnectionStatus.CONNECTED },
      select: { id: true, encryptedCredentials: true, grantedScopes: true,
        accessTokenExpiresAt: true, refreshTokenExpiresAt: true },
      orderBy: { id: "asc" }, take: 10,
    });
    const ready = accounts.filter(account =>
      account.encryptedCredentials &&
      account.grantedScopes.includes("pins:read") &&
      account.grantedScopes.includes("user_accounts:read") &&
      account.accessTokenExpiresAt &&
      account.accessTokenExpiresAt.getTime() > now.getTime() + 20 * 60_000 &&
      !(account.refreshTokenExpiresAt && account.refreshTokenExpiresAt <= now));
    if (ready.length === 0) throw Error("PIN_MAINTENANCE_ACCOUNT_NOT_READY");
    // At most one inventory GET per slot (stalest inventory first), followed by
    // the Pin analytics pass over every account, oldest metrics first.
    let selected: { id: string; kind: GrowthJobType; rank: number } | null = null;
    // Pin analytics also runs in every slot, for all accounts, oldest first.
    const analyticsOrder: { id: string; rank: number }[] = [];
    for (const account of ready) {
      const state = await tx.growthPinterestAnalyticsState.findUnique({
        where: { accountId: account.id },
        select: { inventoryStartedAt: true, inventoryBookmark: true,
          lastInventorySyncAt: true, lastPinAnalyticsSyncAt: true },
      });
      const eligible = await tx.growthPinterestPin.count({
        where: { accountId: account.id, isActive: true, analyticsEligible: true },
      });
      const kind = state
        ? chooseMaintenanceKind(state, eligible, now)
        : GrowthJobType.PINTEREST_PIN_INVENTORY_SYNC;
      if (state && eligible > 0) {
        analyticsOrder.push({ id: account.id,
          rank: state.lastPinAnalyticsSyncAt?.getTime() ?? 0 });
      }
      if (!kind) continue;
      const inventory = kind === GrowthJobType.PINTEREST_PIN_INVENTORY_SYNC;
      const rank = (inventory ? 0 : 1e15) + (inventory
        ? state?.lastInventorySyncAt?.getTime() ?? 0
        : state?.lastPinAnalyticsSyncAt?.getTime() ?? 0);
      if (!selected || rank < selected.rank) {
        selected = { id: account.id, kind, rank };
      }
    }
    if (!selected && analyticsOrder.length === 0) return { status: "SKIPPED_NO_PINS" as const };
    const account = { id: (selected ?? { id: analyticsOrder[0].id }).id };
    // Durable slot reservation is committed before network access. If the
    // process crashes, the slot is not retried and NO GrowthJob is stranded.
    const previous = await tx.growthActivity.count({
      where: { entityType: "GrowthPinterestAccount",
        action: "PIN_MAINTENANCE_SLOT_RESERVED", correlationKey: key },
    });
    if (previous !== 0) return { status: "ALREADY_ATTEMPTED" as const };
    const where = { entityType: "GrowthPinterestProviderBudget",
      entityId: "production-global", action: "PINTEREST_GLOBAL_API_REQUEST_RESERVED" };
    const [hourly, daily] = await Promise.all([
      tx.growthActivity.count({ where: { ...where,
        createdAt: { gte: new Date(now.getTime() - HOUR_MS) } } }),
      tx.growthActivity.count({ where: { ...where,
        createdAt: { gte: new Date(now.getTime() - DAY_MS) } } }),
    ]);
    // Leave ample headroom under the shared global ceilings (600/hour, 6000/day)
    // for publisher, daily analytics and the observer; the durable global
    // budget remains authoritative for the request itself.
    if (hourly >= HOURLY_RESERVE_LIMIT || daily >= DAILY_RESERVE_LIMIT) {
      return { status: "SKIPPED_BUDGET" as const };
    }
    await recordGrowthActivity({
      actorKind: GrowthActivityActorKind.SYSTEM,
      entityType: "GrowthPinterestAccount", entityId: account.id,
      action: "PIN_MAINTENANCE_SLOT_RESERVED", correlationKey: key,
      summary: { jobType: selected?.kind ?? GrowthJobType.PINTEREST_PIN_ANALYTICS_SYNC,
        maxRequests: (selected?.kind === GrowthJobType.PINTEREST_PIN_INVENTORY_SYNC ? 1 : 0) + PIN_ANALYTICS_PER_SLOT,
        noQueue: true },
    }, tx);
    return { status: "ADMITTED" as const, accountId: account.id,
      kind: selected?.kind ?? GrowthJobType.PINTEREST_PIN_ANALYTICS_SYNC,
      analyticsAccounts: analyticsOrder.sort((a, b) => a.rank - b.rank).map(a => a.id) };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 12_000 });
  if (admission.status !== "ADMITTED") {
    return { status: admission.status, growth: "OFF", providerGetsMax: 0 } as const;
  }
  const params = { accountId: admission.accountId, ...range,
    runStartedAt: now.toISOString(), maintenanceBounded: true };
  const inventory = admission.kind === GrowthJobType.PINTEREST_PIN_INVENTORY_SYNC;
  if (inventory) await syncPinterestPinInventory(params);
  // Analytics pass: up to PIN_ANALYTICS_PER_SLOT Pins, stalest account first.
  // A failing account never blocks the others; a budget/rate-limit stop ends
  // the pass cleanly and the next slot continues with the oldest Pins.
  let budget = PIN_ANALYTICS_PER_SLOT;
  let processed = 0;
  let firstError: unknown = null;
  const dueBefore = new Date(now.getTime() - PIN_ANALYTICS_REFRESH_AGE_MS).toISOString();
  for (const accountId of admission.analyticsAccounts) {
    if (budget <= 0) break;
    try {
      const result = await syncPinterestPinAnalytics({ ...params, accountId,
        batch: 0, relevancePrepared: true, maxPins: budget, dueBefore,
        deadlineAt: now.getTime() + PIN_ANALYTICS_MAX_MS });
      processed += result.processed;
      budget -= Math.max(result.processed, 0);
      // Fewer Pins than asked while some are still due means Pinterest's rate
      // limit asked us to stop: leave the rest to the next slot.
      if (result.processed < Math.min(budget + result.processed, 200) && result.remaining > 0) break;
    } catch (error) {
      if (error instanceof PinterestGlobalBudgetBlocked) break;
      firstError ??= error;
    }
  }
  if (firstError && processed === 0 && !inventory) throw firstError;
  await recordGrowthActivity({
    actorKind: GrowthActivityActorKind.SYSTEM,
    entityType: "GrowthPinterestAccount", entityId: admission.accountId,
    action: "PIN_MAINTENANCE_COMPLETED", correlationKey: key,
    summary: { jobType: admission.kind, maxRequests: (inventory ? 1 : 0) + PIN_ANALYTICS_PER_SLOT,
      pinsRefreshed: processed, noQueue: true },
  });
  const [settings, blocking] = await Promise.all([
    prisma.growthSettings.findUnique({ where: { id: "global" },
      select: { enabled: true, attributionEnabled: true, workerActivationExpiresAt: true } }),
    countBlockingGrowthJobs(prisma),
  ]);
  if (!settings || settings.enabled || settings.attributionEnabled ||
      settings.workerActivationExpiresAt !== null || blocking !== 0) {
    throw Error("PIN_MAINTENANCE_POSTCONDITION_FAILED");
  }
  return { status: admission.kind === GrowthJobType.PINTEREST_PIN_INVENTORY_SYNC
    ? "INVENTORY_SUCCEEDED" : "PIN_SUCCEEDED",
    growth: "OFF",
    providerGetsMax: (inventory ? 1 : 0) + PIN_ANALYTICS_PER_SLOT } as const;
}

async function main() {
  try {
    const now = new Date();
    assertPinMaintenanceRuntime(process.env, readFileSync(".deployed-release", "utf8").trim(), {
      username: os.userInfo().username, uid: process.getuid?.() ?? -1,
      cwd: process.cwd(), node: process.execPath,
    }, now);
    const result = await runBoundedPinMaintenance(now);
    console.log("GROWTH_PIN_MAINTENANCE=" + result.status);
    console.log("GROWTH_PIN_MAINTENANCE_GROWTH=" + result.growth);
    console.log("GROWTH_PIN_MAINTENANCE_PROVIDER_GET_MAX=" + result.providerGetsMax);
    console.log("GROWTH_PIN_MAINTENANCE_PROVIDER_WRITES=0");
    console.log("GROWTH_PIN_MAINTENANCE_AI_CALLS=0");
  } catch {
    console.error("GROWTH_PIN_MAINTENANCE=BLOCKED");
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect().catch(() => { process.exitCode = 1; });
  }
}
if (process.env.GROWTH_PIN_MAINTENANCE_ENTRYPOINT === "true") void main();
