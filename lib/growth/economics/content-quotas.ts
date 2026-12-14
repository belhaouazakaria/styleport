import {
  GrowthContentVersionAction,
  GrowthIdeaVersionAction,
  type Prisma,
} from "@prisma/client";
import { GROWTH_SETTINGS_ID } from "@/lib/growth/contracts";
import { NonRetryableGrowthJobError } from "@/lib/growth/errors";
import { prisma } from "@/lib/prisma";

export type GrowthContentQuotaKind = "TRANSLATOR_CREATE" | "TRANSLATOR_IMPROVE" | "IDEA_CREATE";

export class GrowthContentQuotaError extends NonRetryableGrowthJobError {
  constructor(readonly reason: string) {
    super("Growth content quota blocked: " + reason);
    this.name = "GrowthContentQuotaError";
  }
}

export function growthQuotaUtcStart(kind: GrowthContentQuotaKind, now: Date) {
  if (!Number.isFinite(now.getTime())) throw new GrowthContentQuotaError("INVALID_QUOTA_DATE");
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (kind === "IDEA_CREATE") {
    const mondayOffset = (today.getUTCDay() + 6) % 7;
    today.setUTCDate(today.getUTCDate() - mondayOffset);
  }
  return today;
}

type QuotaReadClient = Pick<Prisma.TransactionClient, "growthSettings" | "growthContentVersion" | "growthIdeaVersion">;

/** Translators created for a Pin that crossed the winner threshold. They are
 * exempt from the daily cap (AI budget and quality gates still apply) and do
 * not use up the slot of the ordinary daily translator. */
export type GrowthQuotaOptions = { winner?: boolean };
const WINNER_VERSION = { decision: { is: { evidence: { path: ["winnerSwap"], equals: true } } } } satisfies Prisma.GrowthContentVersionWhereInput;
export function isWinnerDecisionEvidence(evidence: unknown) {
  return Boolean(evidence && typeof evidence === "object" && !Array.isArray(evidence)
    && (evidence as Record<string, unknown>).winnerSwap === true);
}

/** Shared quota calculation. Only the caller's transaction lock makes it authoritative. */
async function checkQuota(
  db: QuotaReadClient, kind: GrowthContentQuotaKind, now: Date, options: GrowthQuotaOptions = {},
) {
  const settings = await db.growthSettings.findUnique({
    where: { id: GROWTH_SETTINGS_ID },
    select: {
      enabled: true, translatorCreatesPerDayCap: true,
      translatorUpdatesPerDayCap: true, ideaCreatesPerWeekCap: true,
    },
  });
  if (!settings?.enabled) throw new GrowthContentQuotaError("GROWTH_DISABLED");
  if (options.winner && kind === "TRANSLATOR_CREATE") return;
  const cap = kind === "TRANSLATOR_CREATE" ? settings.translatorCreatesPerDayCap
    : kind === "TRANSLATOR_IMPROVE" ? settings.translatorUpdatesPerDayCap
    : settings.ideaCreatesPerWeekCap;
  if (!Number.isSafeInteger(cap) || cap < 0) throw new GrowthContentQuotaError("INVALID_CONTENT_CAP");
  const from = growthQuotaUtcStart(kind, now);
  const used = kind === "IDEA_CREATE"
    ? await db.growthIdeaVersion.count({
        where: { action: GrowthIdeaVersionAction.CREATE, createdAt: { gte: from } },
      })
    : (await db.growthContentVersion.count({
        where: {
          action: kind === "TRANSLATOR_CREATE"
            ? GrowthContentVersionAction.CREATE : GrowthContentVersionAction.IMPROVE,
          createdAt: { gte: from },
        },
      })) - (kind === "TRANSLATOR_CREATE" ? await db.growthContentVersion.count({
        where: { action: GrowthContentVersionAction.CREATE, createdAt: { gte: from }, ...WINNER_VERSION },
      }) : 0);
  if (used >= cap) throw new GrowthContentQuotaError(kind + "_LIMIT");
}


/**
 * Read-only, non-authoritative preflight to avoid paying for obviously
 * quota-exhausted content. A concurrent worker can fill the last slot after
 * this check. NEVER use this as the final write authorization.
 */
export async function preflightGrowthContentQuota(
  kind: GrowthContentQuotaKind,
  now = new Date(),
  db: QuotaReadClient = prisma,
  options: GrowthQuotaOptions = {},
) {
  return checkQuota(db, kind, now, options);
}

/**
 * Authoritative check. Caller MUST already hold GrowthSettings FOR UPDATE
 * in the SAME transaction that persists the new content version. Serialize
 * worker mutations and budget-setting changes on that singleton row.
 */
export async function assertGrowthContentQuotaUnderLock(
  tx: QuotaReadClient,
  kind: GrowthContentQuotaKind,
  now = new Date(),
  options: GrowthQuotaOptions = {},
) {
  return checkQuota(tx, kind, now, options);
}
