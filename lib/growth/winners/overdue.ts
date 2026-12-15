import { prisma } from "@/lib/prisma";

const LATE_AFTER_MS = 30 * 60_000;
const LOOKBACK_MS = 3 * 24 * 3_600_000;
const REPEAT_MS = 6 * 3_600_000;

export type OverdueResult = { overdue: number; notified: boolean };

/** Tells the owner on Discord when an approved Pin is still unpublished 30+ minutes
 * after its scheduled time. The message carries a 6-hour bucket, so the notice
 * repeats at most every 6 hours while the problem lasts and never spams. */
export async function checkOverduePins(
  notify: (message: string) => Promise<boolean>, now = new Date(),
): Promise<OverdueResult> {
  const late = new Date(now.getTime() - LATE_AFTER_MS);
  const since = new Date(now.getTime() - LOOKBACK_MS);
  const [publications, sources, blockers] = await Promise.all([
    prisma.growthPinPublication.findMany({
      where: { status: "SCHEDULED", scheduledAt: { lt: late, gte: since } },
      select: { scheduledAt: true, account: { select: { username: true } }, candidate: { select: { title: true } } },
      orderBy: { scheduledAt: "asc" }, take: 10,
    }),
    prisma.growthViralPinTest.findMany({
      where: { status: "APPROVED", scheduledAt: { lt: late, gte: since } },
      select: { scheduledAt: true, title: true, accountId: true },
      orderBy: { scheduledAt: "asc" }, take: 10,
    }),
    prisma.growthJob.groupBy({
      by: ["type"], _count: { _all: true },
      where: { status: { in: ["PENDING", "CLAIMED", "RUNNING", "FAILED_RETRYABLE"] }, type: { not: "PINTEREST_PIN_PUBLISH" } },
    }),
  ]);
  const accounts = new Map((await prisma.growthPinterestAccount.findMany({
    where: { id: { in: sources.map(s => s.accountId).filter((v): v is string => Boolean(v)) } },
    select: { id: true, username: true },
  })).map(a => [a.id, a.username]));
  const lines = [
    ...publications.map(p => ({ at: p.scheduledAt, text: `"${p.candidate.title}" (${p.account.username})` })),
    ...sources.map(s => ({ at: s.scheduledAt as Date, text: `"${s.title}" (${(s.accountId && accounts.get(s.accountId)) || "account"})` })),
  ].filter(l => l.at);
  if (!lines.length) return { overdue: 0, notified: false };
  const stuck = blockers.reduce((n, b) => n + b._count._all, 0);
  const bucket = Math.floor(now.getTime() / REPEAT_MS);
  const message =
    `SayTwist ALERT: ${lines.length} approved Pin(s) did not post on time\n` +
    lines.slice(0, 10).map(l => `- ${l.text}, scheduled ${l.at.toISOString().slice(0, 16).replace("T", " ")} UTC`).join("\n") +
    (stuck > 0 ? `\nLikely cause: ${stuck} other Growth job(s) are pending (${blockers.map(b => b.type).join(", ")}), and the publishers refuse to run while any are open.` : "\nNo blocking job found; check the publisher service logs.") +
    `\n(alert window ${bucket})`;
  return { overdue: lines.length, notified: await notify(message).catch(() => false) };
}
