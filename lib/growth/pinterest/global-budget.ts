import { GrowthActivityActorKind, Prisma } from "@prisma/client";

import { recordGrowthActivity } from "@/lib/growth/activity";
import { prisma } from "@/lib/prisma";

/**
 * Shared production safety ceiling, in addition to the
 * Pinterest quota headers. Shared by the web app, worker and operator probes.
 * No new table: immutable GrowthActivity rows persist across restarts.
 *
 * Admission is committed before any request. Every attempt, including a
 * network timeout, consumes its full allowance. No refunds or hidden retries.
 */
// The app has Standard access: Pinterest limits per user per app per minute (the
// tightest category is 60/minute, universal 100/second) with no daily cap. These
// ceilings average 10/minute, far below that, and real response headers remain
// authoritative (the app pauses everything when they run low).
export const PINTEREST_GLOBAL_HOURLY_CEILING = 600;
export const PINTEREST_GLOBAL_DAILY_CEILING = 6000;
// Reserve twenty attempts for approved writes and six for daily account refresh.
export const PINTEREST_GLOBAL_MAINTENANCE_CEILING = 5974;
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const ENTITY_TYPE = "GrowthPinterestProviderBudget";
const ENTITY_ID = "production-global";
const RESERVED = "PINTEREST_GLOBAL_API_REQUEST_RESERVED";
const COOLDOWN = "PINTEREST_GLOBAL_API_COOLDOWN";

export class PinterestGlobalBudgetBlocked extends Error {
  constructor(
    readonly code:
      | "ADMISSION_CLOSED"
      | "GLOBAL_QUOTA_EXHAUSTED"
      | "PROVIDER_COOLDOWN"
      | "UNSAFE_ENDPOINT"
      | "PROVIDER_QUOTA_UNKNOWN"
      | "TRANSPORT_AMBIGUOUS",
  ) {
    super(code);
  }
}

function actionWhere(action: string, since: Date) {
  return {
    entityType: ENTITY_TYPE,
    entityId: ENTITY_ID,
    action,
    createdAt: { gte: since },
  };
}

type BudgetReader = Pick<Prisma.TransactionClient, "growthActivity">;
async function readGlobalUsage(db: BudgetReader, now: Date) {
  const [cooldowns, hourly, daily, pinWrites] = await Promise.all([
    db.growthActivity.count({
      where: actionWhere(COOLDOWN, new Date(now.getTime() - HOUR)),
    }),
    db.growthActivity.count({
      where: actionWhere(RESERVED, new Date(now.getTime() - HOUR)),
    }),
    db.growthActivity.count({
      where: actionWhere(RESERVED, new Date(now.getTime() - DAY)),
    }),
    db.growthActivity.count({
      where: {
        ...actionWhere(RESERVED, new Date(now.getTime() - DAY)),
        summary: { path: ["requestKind"], equals: "PIN_WRITE" },
      },
    }),
  ]);
  return { cooldowns, hourly, daily, pinWrites };
}

/** Advisory preflight under the caller's settings lock. The committed
 * per-request reservation remains authoritative, including concurrent use. */
export async function hasPinterestMaintenanceCapacity(
  db: BudgetReader = prisma,
  now = new Date(),
  accountAnalytics = false,
) {
  const usage = await readGlobalUsage(db, now);
  return (
    usage.cooldowns === 0 &&
    usage.hourly < PINTEREST_GLOBAL_HOURLY_CEILING &&
    usage.daily < PINTEREST_GLOBAL_DAILY_CEILING &&
    usage.daily - usage.pinWrites < PINTEREST_GLOBAL_MAINTENANCE_CEILING + (accountAnalytics ? 6 : 0)
  );
}

/**
 * The locked GrowthSettings singleton serializes reservations across all app
 * processes. This is NOT a global Redis lock or an in-memory mutex.
 * The transaction must commit before a provider call starts.
 */
export async function reservePinterestGlobalAttempt(
  db = prisma,
  requestKind: "PIN_WRITE" | "ACCOUNT_ANALYTICS" | "OTHER" = "OTHER",
) {
  return db.$transaction(
    async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "GrowthSettings" WHERE "id" = 'global' FOR UPDATE
    `;
      if (locked.length !== 1)
        throw new PinterestGlobalBudgetBlocked("ADMISSION_CLOSED");
      const now = new Date();
      const { cooldowns, hourly, daily, pinWrites } = await readGlobalUsage(
        tx,
        now,
      );
      if (cooldowns > 0)
        throw new PinterestGlobalBudgetBlocked("PROVIDER_COOLDOWN");
      if (
        hourly >= PINTEREST_GLOBAL_HOURLY_CEILING ||
        daily >= PINTEREST_GLOBAL_DAILY_CEILING ||
        (requestKind !== "PIN_WRITE" &&
          daily - pinWrites >= (requestKind === "ACCOUNT_ANALYTICS"
            ? PINTEREST_GLOBAL_MAINTENANCE_CEILING + 6
            : PINTEREST_GLOBAL_MAINTENANCE_CEILING))
      ) {
        throw new PinterestGlobalBudgetBlocked("GLOBAL_QUOTA_EXHAUSTED");
      }
      await recordGrowthActivity(
        {
          actorKind: GrowthActivityActorKind.SYSTEM,
          entityType: ENTITY_TYPE,
          entityId: ENTITY_ID,
          action: RESERVED,
          summary: {
            requestKind,
            maintenanceCeiling: PINTEREST_GLOBAL_MAINTENANCE_CEILING,
            globalHourlyCeiling: PINTEREST_GLOBAL_HOURLY_CEILING,
            globalDailyCeiling: PINTEREST_GLOBAL_DAILY_CEILING,
          },
        },
        tx,
      );
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      timeout: 10_000,
    },
  );
}

/** A fail-closed one-hour pause on ambiguous provider signals. */
async function recordPinterestGlobalCooldown(
  reason: "RATE_LIMITED" | "UNKNOWN_QUOTA" | "TRANSPORT" | "PROVIDER_ERROR",
) {
  await recordGrowthActivity({
    actorKind: GrowthActivityActorKind.SYSTEM,
    entityType: ENTITY_TYPE,
    entityId: ENTITY_ID,
    action: COOLDOWN,
    summary: { reason, windowMinutes: 60 },
  });
}

function isOfficialPinterestV5Url(value: RequestInfo | URL) {
  const raw =
    typeof value === "string" ? value : value instanceof URL ? value.href : "";
  try {
    const url = new URL(raw);
    return (
      url.origin === "https://api.pinterest.com" &&
      url.pathname.startsWith("/v5/") &&
      url.username === "" &&
      url.password === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}

/**
 * Used immediately around each real HTTP request, including token refresh,
 * pagination, account/analytics GETs and Pin writes. Child transport wrappers
 * retain their stricter constraints, including the Phase14E one-GET guard.
 *
 * Test/development calls are not production quota evidence and are not charged.
 */
export async function budgetedPinterestFetch(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  transport: typeof fetch = fetch,
): Promise<Response> {
  if (process.env.NODE_ENV !== "production") return transport(input, init);
  if (!isOfficialPinterestV5Url(input)) {
    throw new PinterestGlobalBudgetBlocked("UNSAFE_ENDPOINT");
  }
  const requestKind =
    new URL(typeof input === "string" ? input : input.toString()).pathname ===
      "/v5/pins" && (init?.method || "GET").toUpperCase() === "POST"
      ? "PIN_WRITE"
      : new URL(typeof input === "string" ? input : input.toString()).pathname === "/v5/user_account/analytics"
        ? "ACCOUNT_ANALYTICS" : "OTHER";
  await reservePinterestGlobalAttempt(prisma, requestKind);
  let response: Response;
  try {
    response = await transport(input, { ...init, redirect: "error" });
  } catch {
    await recordPinterestGlobalCooldown("TRANSPORT").catch(() => undefined);
    throw new PinterestGlobalBudgetBlocked("TRANSPORT_AMBIGUOUS");
  }
  if (response.status === 429 || response.status >= 500) {
    await recordPinterestGlobalCooldown(
      response.status === 429 ? "RATE_LIMITED" : "PROVIDER_ERROR",
    );
    return response;
  }
  if (
    response.ok &&
    new URL(typeof input === "string" ? input : input.toString()).pathname !==
      "/v5/oauth/token"
  ) {
    // OAuth token responses may not expose regular API category headers. They
    // still consume the shared local cap, but cannot imply fresh quota.
    const remaining = response.headers.get("x-ratelimit-remaining");
    const reset = response.headers.get("x-ratelimit-reset");
    const limit = response.headers.get("x-ratelimit-limit");
    if (
      !limit ||
      !/^(?:0|[1-9]\d{0,7})$/.test(remaining || "") ||
      !/^(?:0|[1-9]\d{0,7})$/.test(reset || "") ||
      Number(remaining) <= 5 ||
      Number(reset) > 86_400
    ) {
      await recordPinterestGlobalCooldown("UNKNOWN_QUOTA");
      throw new PinterestGlobalBudgetBlocked("PROVIDER_QUOTA_UNKNOWN");
    }
  }
  return response;
}
