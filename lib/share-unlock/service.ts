import { randomBytes } from "node:crypto";

import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";

import { SHARE_MAX_PENDING_MS, SHARE_MIN_AWAY_MS, type ShareChannel } from "./constants";

/**
 * Share attempts live in the existing key/value settings table (one row per
 * attempt) so no schema change is needed. The key starts with the start time in
 * milliseconds, which makes time-window counts a plain key range.
 */
export const SHARE_KEY_PREFIX = "share-unlock:";

/** Locked results shown, and locked results the visitor moved past without sharing. One row each. */
export const GATE_EVENT_PREFIX = "share-gate:";
export type GateEventKind = "shown" | "skipped";

export async function recordGateEvent(input: { slug: string; kind: GateEventKind; now?: Date }) {
  const at = (input.now ?? new Date()).getTime();
  const key = `${GATE_EVENT_PREFIX}${pad(at)}:${randomBytes(6).toString("hex")}`;
  await prisma.appSetting.create({ data: { key, value: { slug: input.slug, kind: input.kind } as Prisma.InputJsonObject } });
}

export async function getGateEventCounts(now = new Date()) {
  const nowMs = now.getTime();
  const DAY = 86_400_000;
  const rows = await prisma.appSetting.findMany({
    where: { key: { gte: `${GATE_EVENT_PREFIX}${pad(nowMs - 30 * DAY)}`, lt: `${GATE_EVENT_PREFIX}${pad(nowMs + DAY)}` } },
    select: { key: true, value: true },
    take: 50_000,
  });
  const startOfToday = Math.floor(nowMs / DAY) * DAY;
  const empty = () => ({ shown: 0, skipped: 0 });
  const out = { today: empty(), week: empty(), month: empty() };
  for (const row of rows) {
    const at = Number(row.key.slice(GATE_EVENT_PREFIX.length).split(":")[0]);
    const kind = (row.value as { kind?: string } | null)?.kind;
    if (!Number.isFinite(at) || (kind !== "shown" && kind !== "skipped")) continue;
    out.month[kind] += 1;
    if (nowMs - at < 7 * DAY) out.week[kind] += 1;
    if (at >= startOfToday) out.today[kind] += 1;
  }
  return out;
}

export type ConfirmOutcome = "CONFIRMED" | "TOO_EARLY" | "EXPIRED" | "ALREADY" | "UNKNOWN";

interface ShareValue {
  slug: string;
  channel: string;
  ipHash: string;
  startedAtMs: number;
  confirmedAtMs?: number;
  awaySeconds?: number;
}

const pad = (ms: number) => String(Math.max(0, Math.floor(ms))).padStart(13, "0");
const keyFor = (token: string) => {
  const [ms, nonce] = token.split(".");
  return `${SHARE_KEY_PREFIX}${pad(Number(ms))}:${nonce}`;
};

export async function startShare(input: { translatorSlug: string; channel: ShareChannel; ipHash: string; now?: Date }) {
  const startedAtMs = (input.now ?? new Date()).getTime();
  const nonce = randomBytes(18).toString("base64url");
  const token = `${startedAtMs}.${nonce}`;
  const value: ShareValue = { slug: input.translatorSlug, channel: input.channel, ipHash: input.ipHash, startedAtMs };
  await prisma.appSetting.create({ data: { key: keyFor(token), value: value as unknown as Prisma.InputJsonObject } });
  if (Math.random() < 0.02) await pruneStaleStarts(startedAtMs).catch(() => undefined);
  return token;
}

/** Unconfirmed attempts older than a week carry no information; drop them. */
async function pruneStaleStarts(nowMs: number) {
  const cutoff = `${SHARE_KEY_PREFIX}${pad(nowMs - 7 * 86_400_000)}`;
  await prisma.$executeRaw`DELETE FROM "AppSetting" WHERE key LIKE ${SHARE_KEY_PREFIX + "%"} AND key < ${cutoff} AND NOT (value ? 'confirmedAtMs')`;
}

/**
 * Pinterest reports no completion, so a share only counts when the visitor left
 * the page for the minimum time. The server measures the elapsed time itself, so
 * a client cannot confirm early, and each token confirms once.
 */
export async function confirmShare(input: { nonce: string; awaySeconds: number; now?: Date }): Promise<ConfirmOutcome> {
  const now = input.now ?? new Date();
  if (!/^\d{10,14}\.[A-Za-z0-9_-]{16,40}$/.test(input.nonce)) return "UNKNOWN";
  const key = keyFor(input.nonce);
  const row = await prisma.appSetting.findUnique({ where: { key } });
  const value = row?.value as ShareValue | null | undefined;
  if (!row || !value || typeof value.startedAtMs !== "number") return "UNKNOWN";
  if (typeof value.confirmedAtMs === "number") return "ALREADY";
  const elapsed = now.getTime() - value.startedAtMs;
  if (elapsed > SHARE_MAX_PENDING_MS) return "EXPIRED";
  if (elapsed < SHARE_MIN_AWAY_MS || input.awaySeconds * 1000 < SHARE_MIN_AWAY_MS) return "TOO_EARLY";
  const away = Math.min(Math.max(Math.round(input.awaySeconds), 0), 1800);
  // Single atomic claim: only the first request flips the row.
  const claimed = await prisma.$executeRaw`UPDATE "AppSetting" SET value = value || ${JSON.stringify({ confirmedAtMs: now.getTime(), awaySeconds: away })}::jsonb, "updatedAt" = now() WHERE key = ${key} AND NOT (value ? 'confirmedAtMs')`;
  return claimed === 1 ? "CONFIRMED" : "ALREADY";
}

export async function getShareUnlockStats(now = new Date()) {
  const nowMs = now.getTime();
  const startedSince = (ms: number) =>
    prisma.appSetting.count({ where: { key: { gte: `${SHARE_KEY_PREFIX}${pad(nowMs - ms)}`, lt: `${SHARE_KEY_PREFIX}${pad(nowMs + 86_400_000)}` } } });
  const confirmedSince = (ms: number) =>
    prisma.appSetting.count({
      where: { key: { startsWith: SHARE_KEY_PREFIX }, value: { path: ["confirmedAtMs"], gte: nowMs - ms } },
    });
  const DAY = 86_400_000;
  const sinceMidnight = nowMs - Math.floor(nowMs / 86_400_000) * 86_400_000;
  const [startedToday, confirmedToday, startedDay, startedWeek, startedMonth, confirmedDay, confirmedWeek, confirmedMonth, confirmedAll, recent] = await Promise.all([
    startedSince(sinceMidnight),
    confirmedSince(sinceMidnight),
    startedSince(DAY),
    startedSince(7 * DAY),
    startedSince(30 * DAY),
    confirmedSince(DAY),
    confirmedSince(7 * DAY),
    confirmedSince(30 * DAY),
    prisma.appSetting.count({ where: { key: { startsWith: SHARE_KEY_PREFIX }, value: { path: ["confirmedAtMs"], gte: 0 } } }),
    prisma.appSetting.findMany({
      where: { key: { startsWith: SHARE_KEY_PREFIX }, value: { path: ["confirmedAtMs"], gte: nowMs - 30 * DAY } },
      select: { value: true },
      take: 5000,
    }),
  ]);
  const bySlug = new Map<string, number>();
  for (const row of recent) {
    const slug = (row.value as unknown as ShareValue).slug;
    if (slug) bySlug.set(slug, (bySlug.get(slug) ?? 0) + 1);
  }
  return {
    today: { started: startedToday, confirmed: confirmedToday },
    day: { started: startedDay, confirmed: confirmedDay },
    week: { started: startedWeek, confirmed: confirmedWeek },
    month: { started: startedMonth, confirmed: confirmedMonth },
    confirmedAll,
    topTranslators: [...bySlug.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([slug, shares]) => ({ slug, shares })),
  };
}
