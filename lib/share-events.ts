import { randomBytes } from "node:crypto";

import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";

/**
 * Every share a visitor makes, on any channel. Stored one row per share in the
 * existing key/value table (no schema change). The key starts with the time in
 * milliseconds, so time-window counts are a plain key range. No IP, no text.
 * Range bounds are always digit strings: comparing against "~" misbehaves under
 * the database's locale collation (punctuation is ignored) and returns nothing.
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

/** Which of our sites the visitor was on: only a clean hostname is kept. */
export function normalizeShareHost(raw: string | null | undefined) {
  const host = (raw ?? "").split(",")[0].trim().toLowerCase().replace(/:\d+$/, "").replace(/^www\./, "");
  return /^[a-z0-9.-]{3,80}$/.test(host) ? host : null;
}

export async function recordShareEvent(input: { slug: string; method: ShareMethod; host?: string | null; now?: Date }) {
  const at = (input.now ?? new Date()).getTime();
  const key = `${SHARE_EVENT_PREFIX}${pad(at)}:${randomBytes(6).toString("hex")}`;
  const value: Record<string, string> = { slug: input.slug, method: input.method };
  const host = normalizeShareHost(input.host);
  if (host) value.host = host;
  await prisma.appSetting.create({ data: { key, value: value as Prisma.InputJsonObject } });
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
  host?: string;
}

function parseRows(rows: Array<{ key: string; value: unknown }>): EventRow[] {
  const parsed: EventRow[] = [];
  for (const row of rows) {
    const at = Number(row.key.slice(SHARE_EVENT_PREFIX.length).split(":")[0]);
    const value = row.value as { slug?: unknown; method?: unknown; host?: unknown } | null;
    if (!Number.isFinite(at) || !value || typeof value.slug !== "string" || typeof value.method !== "string") continue;
    parsed.push({ at, slug: value.slug, method: value.method, host: typeof value.host === "string" ? value.host : undefined });
  }
  return parsed;
}

export interface ShareBreakdownRow {
  key: string;
  today: number;
  week: number;
  month: number;
}

/**
 * Pure aggregation, kept separate so it can be tested without a database.
 * "Today" is the current calendar day in UTC; the week and month are rolling windows.
 */
export function summarizeShareEvents(events: EventRow[], nowMs: number, allTime: number) {
  const startOfToday = Math.floor(nowMs / DAY) * DAY;
  const inToday = (event: EventRow) => event.at >= startOfToday;
  const inYesterday = (event: EventRow) => event.at >= startOfToday - DAY && event.at < startOfToday;
  const inWeek = (event: EventRow) => nowMs - event.at < 7 * DAY;
  const inMonth = (event: EventRow) => nowMs - event.at < 30 * DAY;

  const breakdown = (pick: (event: EventRow) => string | undefined, limit: number): ShareBreakdownRow[] => {
    const rows = new Map<string, ShareBreakdownRow>();
    for (const event of events) {
      if (!inMonth(event)) continue;
      const key = pick(event) ?? "unknown";
      const row = rows.get(key) ?? { key, today: 0, week: 0, month: 0 };
      row.month += 1;
      if (inWeek(event)) row.week += 1;
      if (inToday(event)) row.today += 1;
      rows.set(key, row);
    }
    return [...rows.values()].sort((a, b) => b.month - a.month || b.today - a.today).slice(0, limit);
  };

  const todayKey = new Date(nowMs).toISOString().slice(0, 10);
  const daily: Array<{ date: string; shares: number; isToday: boolean }> = [];
  for (let i = 13; i >= 0; i -= 1) {
    const date = new Date(startOfToday - i * DAY).toISOString().slice(0, 10);
    daily.push({ date, shares: events.filter((event) => new Date(event.at).toISOString().slice(0, 10) === date).length, isToday: date === todayKey });
  }
  return {
    today: events.filter(inToday).length,
    yesterday: events.filter(inYesterday).length,
    week: events.filter(inWeek).length,
    month: events.filter(inMonth).length,
    allTime,
    byMethod: breakdown((event) => event.method, 10),
    bySite: breakdown((event) => event.host, 6),
    topTranslators: breakdown((event) => event.slug, 15),
    recent: [...events].sort((a, b) => b.at - a.at).slice(0, 20),
    daily,
  };
}

export async function getShareEventStats(now = new Date()) {
  const nowMs = now.getTime();
  const [rows, allTime] = await Promise.all([
    prisma.appSetting.findMany({
      where: { key: { gte: `${SHARE_EVENT_PREFIX}${pad(nowMs - 30 * DAY)}`, lt: `${SHARE_EVENT_PREFIX}${pad(nowMs + DAY)}` } },
      select: { key: true, value: true },
      take: 50_000,
    }),
    prisma.appSetting.count({ where: { key: { startsWith: SHARE_EVENT_PREFIX } } }),
  ]);
  return summarizeShareEvents(parseRows(rows), nowMs, allTime);
}
