import { randomBytes } from "node:crypto";

import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";

/**
 * Every share a visitor makes, on any channel. Stored one row per share in the
 * existing key/value table (no schema change). The key starts with the time in
 * milliseconds, so time-window counts are a plain key range. No IP, no text.
 */
export const SHARE_EVENT_PREFIX = "share-event:";

export const SHARE_METHODS = ["pinterest_page", "pinterest_result", "pinterest_gate", "share_sheet", "copy_link"] as const;
export type ShareMethod = (typeof SHARE_METHODS)[number];

export const SHARE_METHOD_LABELS: Record<ShareMethod, string> = {
  pinterest_page: "Pinterest: share this translator",
  pinterest_result: "Pinterest: share a result",
  pinterest_gate: "Pinterest: share to reveal",
  share_sheet: "Phone share sheet (any app)",
  copy_link: "Copy link",
};

const DAY = 86_400_000;
const RETENTION_DAYS = 180;
const pad = (ms: number) => String(Math.max(0, Math.floor(ms))).padStart(13, "0");

export function isShareMethod(value: unknown): value is ShareMethod {
  return typeof value === "string" && (SHARE_METHODS as readonly string[]).includes(value);
}

export async function recordShareEvent(input: { slug: string; method: ShareMethod; now?: Date }) {
  const at = (input.now ?? new Date()).getTime();
  const key = `${SHARE_EVENT_PREFIX}${pad(at)}:${randomBytes(6).toString("hex")}`;
  await prisma.appSetting.create({ data: { key, value: { slug: input.slug, method: input.method } as Prisma.InputJsonObject } });
  if (Math.random() < 0.01) {
    await prisma.appSetting
      .deleteMany({ where: { key: { startsWith: SHARE_EVENT_PREFIX, lt: `${SHARE_EVENT_PREFIX}${pad(at - RETENTION_DAYS * DAY)}` } } })
      .catch(() => undefined);
  }
}

interface EventRow {
  at: number;
  slug: string;
  method: string;
}

function parseRows(rows: Array<{ key: string; value: unknown }>): EventRow[] {
  const parsed: EventRow[] = [];
  for (const row of rows) {
    const at = Number(row.key.slice(SHARE_EVENT_PREFIX.length).split(":")[0]);
    const value = row.value as { slug?: unknown; method?: unknown } | null;
    if (!Number.isFinite(at) || !value || typeof value.slug !== "string" || typeof value.method !== "string") continue;
    parsed.push({ at, slug: value.slug, method: value.method });
  }
  return parsed;
}

/** Pure aggregation, kept separate so it can be tested without a database. */
export function summarizeShareEvents(events: EventRow[], nowMs: number, allTime: number) {
  const within = (ms: number) => events.filter((event) => nowMs - event.at < ms);
  const month = within(30 * DAY);
  const byMethod = new Map<string, number>();
  const bySlug = new Map<string, number>();
  for (const event of month) {
    byMethod.set(event.method, (byMethod.get(event.method) ?? 0) + 1);
    bySlug.set(event.slug, (bySlug.get(event.slug) ?? 0) + 1);
  }
  const daily: Array<{ date: string; shares: number }> = [];
  for (let i = 13; i >= 0; i -= 1) {
    const date = new Date(nowMs - i * DAY).toISOString().slice(0, 10);
    daily.push({ date, shares: events.filter((event) => new Date(event.at).toISOString().slice(0, 10) === date).length });
  }
  return {
    day: within(DAY).length,
    week: within(7 * DAY).length,
    month: month.length,
    allTime,
    byMethod: [...byMethod.entries()].sort((a, b) => b[1] - a[1]).map(([method, shares]) => ({ method, shares })),
    topTranslators: [...bySlug.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([slug, shares]) => ({ slug, shares })),
    daily,
  };
}

export async function getShareEventStats(now = new Date()) {
  const nowMs = now.getTime();
  const [rows, allTime] = await Promise.all([
    prisma.appSetting.findMany({
      where: { key: { gte: `${SHARE_EVENT_PREFIX}${pad(nowMs - 30 * DAY)}`, lt: `${SHARE_EVENT_PREFIX}~` } },
      select: { key: true, value: true },
      take: 50_000,
    }),
    prisma.appSetting.count({ where: { key: { startsWith: SHARE_EVENT_PREFIX } } }),
  ]);
  return summarizeShareEvents(parseRows(rows), nowMs, allTime);
}
