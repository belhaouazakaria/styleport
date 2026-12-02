import { randomBytes } from "node:crypto";

import { prisma } from "@/lib/prisma";

import { SHARE_MAX_PENDING_MS, SHARE_MIN_AWAY_MS, type ShareChannel } from "./constants";

export type ConfirmOutcome = "CONFIRMED" | "TOO_EARLY" | "EXPIRED" | "ALREADY" | "UNKNOWN";

export async function startShare(input: { translatorSlug: string; channel: ShareChannel; ipHash: string }) {
  const nonce = randomBytes(18).toString("base64url");
  await prisma.shareUnlock.create({
    data: { nonce, translatorSlug: input.translatorSlug, channel: input.channel, ipHash: input.ipHash },
  });
  return nonce;
}

/**
 * Pinterest reports no completion, so a share only counts when the visitor left
 * the page for the minimum time. The server measures the elapsed time itself, so
 * a client cannot confirm early, and each token confirms once.
 */
export async function confirmShare(input: { nonce: string; awaySeconds: number; now?: Date }): Promise<ConfirmOutcome> {
  const now = input.now ?? new Date();
  const row = await prisma.shareUnlock.findUnique({ where: { nonce: input.nonce } });
  if (!row) return "UNKNOWN";
  if (row.confirmedAt) return "ALREADY";
  const elapsed = now.getTime() - row.startedAt.getTime();
  if (elapsed > SHARE_MAX_PENDING_MS) return "EXPIRED";
  if (elapsed < SHARE_MIN_AWAY_MS || input.awaySeconds * 1000 < SHARE_MIN_AWAY_MS) return "TOO_EARLY";
  const claimed = await prisma.shareUnlock.updateMany({
    where: { id: row.id, confirmedAt: null },
    data: { confirmedAt: now, awaySeconds: Math.min(Math.max(Math.round(input.awaySeconds), 0), 1800) },
  });
  return claimed.count === 1 ? "CONFIRMED" : "ALREADY";
}

export async function getShareUnlockStats(now = new Date()) {
  const since = (ms: number) => new Date(now.getTime() - ms);
  const windows = { day: since(86_400_000), week: since(7 * 86_400_000), month: since(30 * 86_400_000) };
  const [startedDay, startedWeek, startedMonth, confirmedDay, confirmedWeek, confirmedMonth, confirmedAll, top] = await Promise.all([
    prisma.shareUnlock.count({ where: { startedAt: { gte: windows.day } } }),
    prisma.shareUnlock.count({ where: { startedAt: { gte: windows.week } } }),
    prisma.shareUnlock.count({ where: { startedAt: { gte: windows.month } } }),
    prisma.shareUnlock.count({ where: { confirmedAt: { gte: windows.day } } }),
    prisma.shareUnlock.count({ where: { confirmedAt: { gte: windows.week } } }),
    prisma.shareUnlock.count({ where: { confirmedAt: { gte: windows.month } } }),
    prisma.shareUnlock.count({ where: { confirmedAt: { not: null } } }),
    prisma.shareUnlock.groupBy({
      by: ["translatorSlug"],
      where: { confirmedAt: { gte: windows.month } },
      _count: { _all: true },
      orderBy: { _count: { translatorSlug: "desc" } },
      take: 5,
    }),
  ]);
  return {
    day: { started: startedDay, confirmed: confirmedDay },
    week: { started: startedWeek, confirmed: confirmedWeek },
    month: { started: startedMonth, confirmed: confirmedMonth },
    confirmedAll,
    topTranslators: top.map((row) => ({ slug: row.translatorSlug, shares: row._count._all })),
  };
}
