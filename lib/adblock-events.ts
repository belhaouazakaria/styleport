import { randomBytes } from "node:crypto";

import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { normalizeShareHost } from "@/lib/share-events";

/**
 * Ad blocker notice stats. One row per event in the existing key/value table
 * (no schema change, the deploy gate rejects new migrations). The key starts
 * with the time in milliseconds so time windows are a plain key range.
 * Stored per event: kind, a random anonymous visitor id made in the browser,
 * the site host and the page path. No IP, no user agent.
 */
export const ADBLOCK_EVENT_PREFIX = "adblock-event:";
export const ADBLOCK_NOTICE_SETTING_KEY = "adblockNoticeEnabled";

export const ADBLOCK_EVENT_KINDS = ["shown", "skipped", "disabled", "recovered"] as const;
export type AdBlockEventKind = (typeof ADBLOCK_EVENT_KINDS)[number];

const DAY = 86_400_000;
const RETENTION_DAYS = 180;
const pad = (ms: number) => String(Math.max(0, Math.floor(ms))).padStart(13, "0");

export function isAdBlockEventKind(value: unknown): value is AdBlockEventKind {
  return typeof value === "string" && (ADBLOCK_EVENT_KINDS as readonly string[]).includes(value);
}

export function normalizeVisitorId(value: unknown) {
  return typeof value === "string" && /^[a-z0-9]{8,40}$/i.test(value) ? value.toLowerCase() : null;
}

export function normalizeEventPath(value: unknown) {
  if (typeof value !== "string" || !value.startsWith("/")) return null;
  const path = value.split(/[?#]/)[0].slice(0, 160);
  return /^\/[A-Za-z0-9/_.\-~%]*$/.test(path) ? path : null;
}

export async function recordAdBlockEvent(input: {
  kind: AdBlockEventKind;
  visitor: string;
  path?: string | null;
  host?: string | null;
  now?: Date;
}) {
  const at = (input.now ?? new Date()).getTime();
  const key = `${ADBLOCK_EVENT_PREFIX}${pad(at)}:${randomBytes(6).toString("hex")}`;
  const value: Record<string, string> = { kind: input.kind, visitor: input.visitor };
  const host = normalizeShareHost(input.host);
  if (host) value.host = host;
  if (input.path) value.path = input.path;
  await prisma.appSetting.create({ data: { key, value: value as Prisma.InputJsonObject } });
  if (Math.random() < 0.01) {
    await prisma.appSetting
      .deleteMany({ where: { key: { startsWith: ADBLOCK_EVENT_PREFIX, lt: `${ADBLOCK_EVENT_PREFIX}${pad(at - RETENTION_DAYS * DAY)}` } } })
      .catch(() => undefined);
  }
}

export interface AdBlockEventRow {
  at: number;
  kind: AdBlockEventKind;
  visitor: string;
  host?: string;
  path?: string;
}

function parseRows(rows: Array<{ key: string; value: unknown }>): AdBlockEventRow[] {
  const parsed: AdBlockEventRow[] = [];
  for (const row of rows) {
    const at = Number(row.key.slice(ADBLOCK_EVENT_PREFIX.length).split(":")[0]);
    const value = row.value as { kind?: unknown; visitor?: unknown; host?: unknown; path?: unknown } | null;
    if (!Number.isFinite(at) || !value || !isAdBlockEventKind(value.kind) || typeof value.visitor !== "string") continue;
    parsed.push({
      at,
      kind: value.kind,
      visitor: value.visitor,
      host: typeof value.host === "string" ? value.host : undefined,
      path: typeof value.path === "string" ? value.path : undefined,
    });
  }
  return parsed;
}

export interface AdBlockWindow {
  shown: number;
  skipped: number;
  disabled: number;
  recovered: number;
  /** Different visitors who saw the notice. */
  uniqueShown: number;
  /** Different visitors who turned their blocker off (now or on a later visit). */
  uniqueConverted: number;
}

const emptyWindow = (): AdBlockWindow => ({ shown: 0, skipped: 0, disabled: 0, recovered: 0, uniqueShown: 0, uniqueConverted: 0 });

function windowOf(events: AdBlockEventRow[]): AdBlockWindow {
  const out = emptyWindow();
  const shownBy = new Set<string>();
  const convertedBy = new Set<string>();
  for (const event of events) {
    out[event.kind] += 1;
    if (event.kind === "shown") shownBy.add(event.visitor);
    if (event.kind === "disabled" || event.kind === "recovered") convertedBy.add(event.visitor);
  }
  out.uniqueShown = shownBy.size;
  out.uniqueConverted = convertedBy.size;
  return out;
}

/** Pure aggregation, separate so it can be tested without a database. "Today" is the UTC calendar day. */
export function summarizeAdBlockEvents(events: AdBlockEventRow[], nowMs: number, days = 30) {
  const startOfToday = Math.floor(nowMs / DAY) * DAY;
  const inRange = events.filter((event) => nowMs - event.at < days * DAY);

  const daily: Array<{ date: string; isToday: boolean } & Pick<AdBlockWindow, "shown" | "skipped" | "disabled" | "recovered">> = [];
  const todayKey = new Date(nowMs).toISOString().slice(0, 10);
  const byDate = new Map<string, AdBlockEventRow[]>();
  for (const event of inRange) {
    const date = new Date(event.at).toISOString().slice(0, 10);
    byDate.set(date, [...(byDate.get(date) ?? []), event]);
  }
  for (let i = Math.min(days, 30) - 1; i >= 0; i -= 1) {
    const date = new Date(startOfToday - i * DAY).toISOString().slice(0, 10);
    const { shown, skipped, disabled, recovered } = windowOf(byDate.get(date) ?? []);
    daily.push({ date, isToday: date === todayKey, shown, skipped, disabled, recovered });
  }

  const pageCounts = new Map<string, number>();
  const hostCounts = new Map<string, number>();
  for (const event of inRange) {
    if (event.kind !== "shown") continue;
    const page = event.path ?? "unknown";
    pageCounts.set(page, (pageCounts.get(page) ?? 0) + 1);
    const host = event.host ?? "unknown";
    hostCounts.set(host, (hostCounts.get(host) ?? 0) + 1);
  }
  const top = (counts: Map<string, number>, limit: number) =>
    [...counts.entries()].map(([key, shown]) => ({ key, shown })).sort((a, b) => b.shown - a.shown).slice(0, limit);

  return {
    days,
    today: windowOf(events.filter((event) => event.at >= startOfToday)),
    week: windowOf(events.filter((event) => nowMs - event.at < 7 * DAY)),
    range: windowOf(inRange),
    daily,
    topPages: top(pageCounts, 15),
    bySite: top(hostCounts, 6),
  };
}

export const ADBLOCK_RANGE_OPTIONS = [7, 30, 90] as const;

export async function getAdBlockEventStats(days = 30, now = new Date()) {
  const nowMs = now.getTime();
  const range = (ADBLOCK_RANGE_OPTIONS as readonly number[]).includes(days) ? days : 30;
  const rows = await prisma.appSetting.findMany({
    where: { key: { gte: `${ADBLOCK_EVENT_PREFIX}${pad(nowMs - range * DAY)}`, lt: `${ADBLOCK_EVENT_PREFIX}${pad(nowMs + DAY)}` } },
    select: { key: true, value: true },
    take: 200_000,
  });
  return summarizeAdBlockEvents(parseRows(rows), nowMs, range);
}

let enabledCache: { value: boolean; expiresAt: number } | null = null;

/** On by default. Cached for a minute so public pages add almost no database load. */
export async function getAdBlockNoticeEnabled(): Promise<boolean> {
  if (enabledCache && enabledCache.expiresAt > Date.now()) return enabledCache.value;
  const row = await prisma.appSetting.findUnique({ where: { key: ADBLOCK_NOTICE_SETTING_KEY } }).catch(() => null);
  const value = typeof row?.value === "boolean" ? row.value : true;
  enabledCache = { value, expiresAt: Date.now() + 60_000 };
  return value;
}

export async function setAdBlockNoticeEnabled(enabled: boolean) {
  await prisma.appSetting.upsert({
    where: { key: ADBLOCK_NOTICE_SETTING_KEY },
    update: { value: enabled },
    create: { key: ADBLOCK_NOTICE_SETTING_KEY, value: enabled },
  });
  enabledCache = null;
}
