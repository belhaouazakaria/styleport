import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { isPolicyNoindex } from "@/lib/seo/index-policy";

/**
 * Per-translator search indexing decision.
 *
 * A translator page is offered to Google only when someone chose to index it
 * (status INDEXED) AND it has a published unique page. Everything else,
 * including every newly created translator, is noindex and left out of the
 * sitemap. Policy-noindex slugs (lib/seo/index-policy.ts) can never be indexed.
 *
 * Stored as one AppSetting row per translator (`seo.translatorIndexing.<id>`)
 * because production deploys are gated on a fixed migration set.
 */
export const SEARCH_INDEXING_PREFIX = "seo.translatorIndexing.";
export const SEARCH_INDEXING_STATUSES = ["NOINDEX", "CONTENT_PENDING", "INDEXED"] as const;
export type SearchIndexingStatus = (typeof SEARCH_INDEXING_STATUSES)[number];

export interface SearchIndexingRecord {
  status: SearchIndexingStatus;
  /** The search phrase the page should rank for, e.g. "jester translator". */
  targetKeyword: string | null;
  /** Keyword Planner average monthly searches, as the range it reports (e.g. "100-1K"). */
  keywordVolume: string | null;
  /** When the status last changed. */
  decidedAt: string | null;
  /** Who made the last decision (admin email), if known. */
  decidedBy: string | null;
  /** When someone last reviewed this translator, even if the status stayed the same. */
  reviewedAt: string | null;
  note: string | null;
  /** Most recent status changes, newest first (capped). */
  history: SearchIndexingHistoryEntry[];
}

export interface SearchIndexingHistoryEntry {
  at: string;
  by: string | null;
  from: SearchIndexingStatus;
  to: SearchIndexingStatus;
}

const HISTORY_LIMIT = 20;

export const DEFAULT_SEARCH_INDEXING: Readonly<SearchIndexingRecord> = Object.freeze({
  status: "NOINDEX",
  targetKeyword: null,
  keywordVolume: null,
  decidedAt: null,
  decidedBy: null,
  reviewedAt: null,
  note: null,
  history: [],
}) as Readonly<SearchIndexingRecord>;

type Db = Pick<typeof prisma, "appSetting">;

const CACHE_TTL_MS = 60_000;
let cache: { expiresAt: number; map: Map<string, SearchIndexingRecord> } | null = null;

export function searchIndexingKey(translatorId: string) {
  return SEARCH_INDEXING_PREFIX + translatorId;
}

function isStatus(value: unknown): value is SearchIndexingStatus {
  return typeof value === "string" && (SEARCH_INDEXING_STATUSES as readonly string[]).includes(value);
}

function optionalString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function parseSearchIndexingRecord(value: unknown): SearchIndexingRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...DEFAULT_SEARCH_INDEXING, history: [] };
  const raw = value as Record<string, unknown>;
  const history = Array.isArray(raw.history)
    ? raw.history.flatMap((entry): SearchIndexingHistoryEntry[] => {
      if (!entry || typeof entry !== "object") return [];
      const item = entry as Record<string, unknown>;
      const at = optionalString(item.at);
      if (!at || !isStatus(item.from) || !isStatus(item.to)) return [];
      return [{ at, by: optionalString(item.by), from: item.from, to: item.to }];
    }).slice(0, HISTORY_LIMIT)
    : [];
  return {
    status: isStatus(raw.status) ? raw.status : "NOINDEX",
    targetKeyword: optionalString(raw.targetKeyword),
    keywordVolume: optionalString(raw.keywordVolume),
    decidedAt: optionalString(raw.decidedAt),
    decidedBy: optionalString(raw.decidedBy),
    reviewedAt: optionalString(raw.reviewedAt),
    note: optionalString(raw.note),
    history,
  };
}

export function invalidateSearchIndexingCache() {
  cache = null;
}

/**
 * All stored decisions, keyed by translator id. Fails closed: if the rows
 * cannot be read, every translator is treated as NOINDEX.
 */
export async function getSearchIndexingMap(
  db: Db = prisma,
  options: { fresh?: boolean } = {},
): Promise<Map<string, SearchIndexingRecord>> {
  const now = Date.now();
  if (!options.fresh && db === prisma && cache && cache.expiresAt > now) return cache.map;
  try {
    const rows = await db.appSetting.findMany({
      where: { key: { startsWith: SEARCH_INDEXING_PREFIX } },
      select: { key: true, value: true },
    });
    const map = new Map(
      rows.map((row) => [row.key.slice(SEARCH_INDEXING_PREFIX.length), parseSearchIndexingRecord(row.value)]),
    );
    if (db === prisma) cache = { expiresAt: now + CACHE_TTL_MS, map };
    return map;
  } catch (error) {
    console.error("[search-indexing] Could not load indexing decisions; treating all as noindex.", error);
    return new Map();
  }
}

export function searchIndexingFor(map: Map<string, SearchIndexingRecord>, translatorId: string): SearchIndexingRecord {
  return map.get(translatorId) ?? { ...DEFAULT_SEARCH_INDEXING, history: [] };
}

export async function getSearchIndexing(translatorId: string, db: Db = prisma) {
  return searchIndexingFor(await getSearchIndexingMap(db), translatorId);
}

export function isSearchIndexable(input: { status: SearchIndexingStatus; hasUniquePage: boolean; slug: string }) {
  return input.status === "INDEXED" && input.hasUniquePage && !isPolicyNoindex(input.slug);
}

export type SearchIndexingPatch = Partial<Pick<SearchIndexingRecord, "status" | "targetKeyword" | "keywordVolume" | "note">>;

export async function setSearchIndexing(
  translatorId: string,
  patch: SearchIndexingPatch,
  db: Db = prisma,
  options: { by?: string | null; reviewed?: boolean; now?: Date } = {},
): Promise<SearchIndexingRecord> {
  if (patch.status !== undefined && !isStatus(patch.status)) {
    throw new Error(`Unknown search indexing status: ${String(patch.status)}`);
  }
  const key = searchIndexingKey(translatorId);
  const existing = await db.appSetting.findUnique({ where: { key } });
  const current = existing ? parseSearchIndexingRecord(existing.value) : { ...DEFAULT_SEARCH_INDEXING, history: [] };
  const at = (options.now ?? new Date()).toISOString();
  const by = options.by ?? null;
  const statusChanged = patch.status !== undefined && patch.status !== current.status;
  const next: SearchIndexingRecord = {
    ...current,
    ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)),
    decidedAt: statusChanged ? at : current.decidedAt,
    decidedBy: statusChanged ? by : current.decidedBy,
    reviewedAt: statusChanged || options.reviewed ? at : current.reviewedAt,
    history: statusChanged
      ? [{ at, by, from: current.status, to: patch.status! }, ...current.history].slice(0, HISTORY_LIMIT)
      : current.history,
  };
  const value = JSON.parse(JSON.stringify(next)) as Prisma.InputJsonObject;
  await db.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
  invalidateSearchIndexingCache();
  return next;
}
