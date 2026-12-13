import { prisma } from "@/lib/prisma";
import {
  defaultTargetKeyword,
  normalizeKeyword,
  normalizeVolume,
  parseKeywordPlannerExport,
  volumeSortValue,
} from "@/lib/seo/keyword-planner";
import { isPolicyNoindex } from "@/lib/seo/index-policy";
import {
  getSearchIndexingMap,
  searchIndexingFor,
  setSearchIndexing,
  type SearchIndexingRecord,
  type SearchIndexingStatus,
} from "@/lib/seo/search-indexing";
import { getTranslatorListing, type ListingOverride, type ListingReason } from "@/lib/seo/translator-listing";
import { parseTranslatorPage } from "@/lib/translator-page";

/** Per-translator indexing went live on this day; translators created since are "new". */
export const SEARCH_INDEXING_LAUNCH = "2026-12-12";
/** Soft cap on translators moved to INDEXED per rolling 7 days. */
export const WEEKLY_INDEX_CAP = 10;
const DAY_MS = 86_400_000;

export type SearchIndexingAction = "index" | "keep_noindex" | "revert_noindex";

export interface SearchIndexingAdminRow {
  id: string;
  slug: string;
  name: string;
  createdAt: string;
  status: SearchIndexingStatus;
  /** What Google actually gets: INDEXED + unique page + not policy-locked. */
  live: boolean;
  policyLocked: boolean;
  hasUniquePage: boolean;
  targetKeyword: string;
  keywordVolume: string | null;
  volumeSort: number;
  gscImpressions: number;
  gscClicks: number;
  uses90: number;
  /** Linked from navigation (homepage, /translators, search, related links). */
  listed: boolean;
  listingReason: ListingReason | null;
  listingOverride: ListingOverride | null;
  uses30: number;
  isNew: boolean;
  reviewedAt: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  history: SearchIndexingRecord["history"];
}

export interface SearchIndexingAdminData {
  rows: SearchIndexingAdminRow[];
  summary: {
    total: number;
    live: number;
    indexed: number;
    pending: number;
    noindex: number;
    undecided: number;
    newUndecided: number;
    policyLocked: number;
    listed: number;
  };
  weeklyIndexed: number;
  weeklyCap: number;
  gscSince: string | null;
}

type TranslatorBasics = {
  id: string;
  slug: string;
  name: string;
  createdAt: Date;
  editorialDrafts: Array<{ payload: unknown }>;
};

async function loadTranslators(where: { id?: { in: string[] } } = {}): Promise<TranslatorBasics[]> {
  return prisma.translator.findMany({
    where: { isActive: true, archivedAt: null, slug: { not: "" }, ...where },
    select: {
      id: true,
      slug: true,
      name: true,
      createdAt: true,
      editorialDrafts: {
        where: { status: "PUBLISHED", reviewedById: { not: null }, reviewedAt: { not: null }, publishedAt: { not: null } },
        select: { payload: true },
        orderBy: { publishedAt: "desc" },
        take: 1,
      },
    },
    orderBy: { name: "asc" },
  });
}

function hasUniquePage(translator: TranslatorBasics) {
  const payload = translator.editorialDrafts[0]?.payload as { page?: unknown } | null | undefined;
  return parseTranslatorPage(payload?.page) !== null;
}

function targetKeywordFor(record: SearchIndexingRecord, name: string) {
  return record.targetKeyword || defaultTargetKeyword(name);
}

function countIndexedThisWeek(decisions: Map<string, SearchIndexingRecord>, now: Date) {
  const since = now.getTime() - 7 * DAY_MS;
  let count = 0;
  for (const record of decisions.values()) {
    for (const entry of record.history) {
      if (entry.to === "INDEXED" && Date.parse(entry.at) >= since) count += 1;
    }
  }
  return count;
}

async function loadUsage(since: Date) {
  const rows = await prisma.translationLog.groupBy({
    by: ["translatorId"],
    where: { createdAt: { gte: since } },
    _count: { _all: true },
  });
  return new Map(rows.map((row) => [row.translatorId, row._count._all]));
}

type GscPageMetrics = { rows?: Array<{ key?: string; clicks?: number; impressions?: number }> };

/** Search Console page totals from the daily collector, keyed by translator slug. */
async function loadSearchConsolePages(since: Date) {
  const days = await prisma.growthExternalAnalyticsDaily.findMany({
    where: { source: "SEARCH_CONSOLE", accountId: { endsWith: "#pages" }, metricDate: { gte: since } },
    select: { metricDate: true, metrics: true },
    orderBy: { metricDate: "asc" },
  });
  const bySlug = new Map<string, { clicks: number; impressions: number }>();
  for (const day of days) {
    for (const row of (day.metrics as GscPageMetrics | null)?.rows ?? []) {
      const slug = row.key?.match(/\/translators\/([^/?#]+)/)?.[1];
      if (!slug) continue;
      const total = bySlug.get(slug) ?? { clicks: 0, impressions: 0 };
      total.clicks += Number(row.clicks) || 0;
      total.impressions += Number(row.impressions) || 0;
      bySlug.set(slug, total);
    }
  }
  return { bySlug, since: days[0]?.metricDate.toISOString().slice(0, 10) ?? null };
}

export async function getSearchIndexingAdminData(now = new Date()): Promise<SearchIndexingAdminData> {
  const since = new Date(now.getTime() - 90 * DAY_MS);
  const [translators, decisions, usage, gsc, listing] = await Promise.all([
    loadTranslators(),
    getSearchIndexingMap(prisma, { fresh: true }),
    loadUsage(since).catch((error) => {
      console.error("[seo-indexing] usage counts unavailable", error);
      return new Map<string, number>();
    }),
    loadSearchConsolePages(since).catch((error) => {
      console.error("[seo-indexing] Search Console rows unavailable", error);
      return { bySlug: new Map<string, { clicks: number; impressions: number }>(), since: null };
    }),
    getTranslatorListing({ fresh: true }).catch((error) => {
      console.error("[seo-indexing] listing unavailable", error);
      return null;
    }),
  ]);
  const launch = Date.parse(`${SEARCH_INDEXING_LAUNCH}T00:00:00.000Z`);

  const rows = translators.map((translator): SearchIndexingAdminRow => {
    const record = searchIndexingFor(decisions, translator.id);
    const unique = hasUniquePage(translator);
    const policyLocked = isPolicyNoindex(translator.slug);
    const search = gsc.bySlug.get(translator.slug);
    return {
      id: translator.id,
      slug: translator.slug,
      name: translator.name,
      createdAt: translator.createdAt.toISOString(),
      status: record.status,
      live: record.status === "INDEXED" && unique && !policyLocked,
      policyLocked,
      hasUniquePage: unique,
      targetKeyword: targetKeywordFor(record, translator.name),
      keywordVolume: record.keywordVolume,
      volumeSort: volumeSortValue(record.keywordVolume),
      gscImpressions: search?.impressions ?? 0,
      gscClicks: search?.clicks ?? 0,
      uses90: usage.get(translator.id) ?? 0,
      listed: listing?.details.get(translator.id)?.listed ?? false,
      listingReason: listing?.details.get(translator.id)?.reason ?? null,
      listingOverride: listing?.details.get(translator.id)?.override ?? null,
      uses30: listing?.details.get(translator.id)?.recentUses ?? 0,
      isNew: !record.reviewedAt && translator.createdAt.getTime() >= launch,
      reviewedAt: record.reviewedAt,
      decidedAt: record.decidedAt,
      decidedBy: record.decidedBy,
      history: record.history,
    };
  });

  return {
    rows,
    summary: {
      total: rows.length,
      live: rows.filter((row) => row.live).length,
      indexed: rows.filter((row) => row.status === "INDEXED").length,
      pending: rows.filter((row) => row.status === "CONTENT_PENDING").length,
      noindex: rows.filter((row) => row.status === "NOINDEX").length,
      undecided: rows.filter((row) => !row.reviewedAt && row.status === "NOINDEX").length,
      newUndecided: rows.filter((row) => row.isNew).length,
      policyLocked: rows.filter((row) => row.policyLocked).length,
      listed: rows.filter((row) => row.listed).length,
    },
    weeklyIndexed: countIndexedThisWeek(decisions, now),
    weeklyCap: WEEKLY_INDEX_CAP,
    gscSince: gsc.since,
  };
}

/** Translators created since launch that nobody has reviewed yet (sidebar badge). */
export async function countNewUndecidedTranslators() {
  try {
    const [translators, decisions] = await Promise.all([
      prisma.translator.findMany({
        where: { isActive: true, archivedAt: null, createdAt: { gte: new Date(`${SEARCH_INDEXING_LAUNCH}T00:00:00.000Z`) } },
        select: { id: true },
      }),
      getSearchIndexingMap(),
    ]);
    return translators.filter((translator) => !searchIndexingFor(decisions, translator.id).reviewedAt).length;
  } catch {
    return 0;
  }
}

export interface DecisionOutcome {
  translatorId: string;
  slug: string;
  from: SearchIndexingStatus;
  to: SearchIndexingStatus | null;
  /** Why the action was refused for this translator. */
  error?: "POLICY_LOCKED" | "NOT_FOUND";
}

/** Pure planning step, exported for tests. */
export function planSearchIndexingDecision(
  action: SearchIndexingAction,
  translator: { slug: string; hasUniquePage: boolean },
): { to: SearchIndexingStatus } | { error: "POLICY_LOCKED" } {
  if (action === "index") {
    if (isPolicyNoindex(translator.slug)) return { error: "POLICY_LOCKED" };
    return { to: translator.hasUniquePage ? "INDEXED" : "CONTENT_PENDING" };
  }
  // "keep_noindex" and "revert_noindex" both end at NOINDEX; keep_noindex also
  // marks the translator as reviewed so it leaves the "never decided" list.
  return { to: "NOINDEX" };
}

export type DecisionResult =
  | { status: "APPLIED"; outcomes: DecisionOutcome[]; weeklyIndexed: number; weeklyCap: number }
  | { status: "NEEDS_CONFIRMATION"; outcomes: DecisionOutcome[]; weeklyIndexed: number; weeklyCap: number; wouldIndex: number };

export async function applySearchIndexingDecision(input: {
  translatorIds: string[];
  action: SearchIndexingAction;
  by: string | null;
  confirmOverCap?: boolean;
  now?: Date;
}): Promise<DecisionResult> {
  const now = input.now ?? new Date();
  const ids = [...new Set(input.translatorIds)].slice(0, 500);
  const [translators, decisions] = await Promise.all([
    loadTranslators({ id: { in: ids } }),
    getSearchIndexingMap(prisma, { fresh: true }),
  ]);
  const byId = new Map(translators.map((translator) => [translator.id, translator]));

  const outcomes: DecisionOutcome[] = ids.map((id) => {
    const translator = byId.get(id);
    const from = searchIndexingFor(decisions, id).status;
    if (!translator) return { translatorId: id, slug: "", from, to: null, error: "NOT_FOUND" };
    const plan = planSearchIndexingDecision(input.action, { slug: translator.slug, hasUniquePage: hasUniquePage(translator) });
    return "error" in plan
      ? { translatorId: id, slug: translator.slug, from, to: null, error: plan.error }
      : { translatorId: id, slug: translator.slug, from, to: plan.to };
  });

  const weeklyIndexed = countIndexedThisWeek(decisions, now);
  const wouldIndex = outcomes.filter((outcome) => outcome.to === "INDEXED" && outcome.from !== "INDEXED").length;
  if (wouldIndex > 0 && weeklyIndexed + wouldIndex > WEEKLY_INDEX_CAP && !input.confirmOverCap) {
    return { status: "NEEDS_CONFIRMATION", outcomes, weeklyIndexed, weeklyCap: WEEKLY_INDEX_CAP, wouldIndex };
  }

  for (const outcome of outcomes) {
    if (!outcome.to) continue;
    await setSearchIndexing(outcome.translatorId, { status: outcome.to }, prisma, { by: input.by, reviewed: true, now });
  }
  return { status: "APPLIED", outcomes, weeklyIndexed: weeklyIndexed + wouldIndex, weeklyCap: WEEKLY_INDEX_CAP };
}

export async function updateSearchIndexingKeyword(input: {
  translatorId: string;
  targetKeyword?: string | null;
  keywordVolume?: string | null;
  by: string | null;
}) {
  const translator = await prisma.translator.findUnique({ where: { id: input.translatorId }, select: { id: true } });
  if (!translator) return null;
  const patch: { targetKeyword?: string | null; keywordVolume?: string | null } = {};
  if (input.targetKeyword !== undefined) patch.targetKeyword = input.targetKeyword ? normalizeKeyword(input.targetKeyword) || null : null;
  if (input.keywordVolume !== undefined) {
    patch.keywordVolume = input.keywordVolume ? normalizeVolume(input.keywordVolume) ?? "0" : null;
  }
  return setSearchIndexing(input.translatorId, patch, prisma, { by: input.by });
}

export interface KeywordImportChange {
  translatorId: string;
  slug: string;
  name: string;
  keyword: string;
  from: string | null;
  to: string;
}

export interface KeywordImportResult {
  applied: boolean;
  parsedKeywords: number;
  changes: KeywordImportChange[];
  unchanged: number;
  unmatchedKeywords: string[];
}

/**
 * Matches Keyword Planner rows to translators by target keyword (or, failing
 * that, by name) and fills in the monthly searches. Preview unless apply.
 * A keyword with no volume in the export is stored as "0" (checked, no demand).
 */
export async function importKeywordPlannerVolumes(input: { text: string; apply: boolean; by: string | null }): Promise<KeywordImportResult> {
  const parsed = parseKeywordPlannerExport(input.text);
  const [translators, decisions] = await Promise.all([loadTranslators(), getSearchIndexingMap(prisma, { fresh: true })]);

  const byKeyword = new Map<string, TranslatorBasics[]>();
  const add = (keyword: string, translator: TranslatorBasics) => {
    if (!keyword) return;
    const list = byKeyword.get(keyword) ?? [];
    if (!list.includes(translator)) list.push(translator);
    byKeyword.set(keyword, list);
  };
  for (const translator of translators) {
    add(targetKeywordFor(searchIndexingFor(decisions, translator.id), translator.name), translator);
  }
  for (const translator of translators) {
    const name = normalizeKeyword(translator.name);
    if (!byKeyword.has(name)) add(name, translator);
  }

  const changes: KeywordImportChange[] = [];
  const unmatchedKeywords: string[] = [];
  let unchanged = 0;
  for (const row of parsed) {
    const matches = byKeyword.get(row.keyword);
    if (!matches?.length) {
      unmatchedKeywords.push(row.keyword);
      continue;
    }
    for (const translator of matches) {
      const from = searchIndexingFor(decisions, translator.id).keywordVolume;
      const to = row.volume ?? "0";
      if (from === to) {
        unchanged += 1;
        continue;
      }
      changes.push({ translatorId: translator.id, slug: translator.slug, name: translator.name, keyword: row.keyword, from, to });
    }
  }

  if (input.apply) {
    for (const change of changes) {
      await setSearchIndexing(change.translatorId, { keywordVolume: change.to }, prisma, { by: input.by });
    }
  }
  return { applied: input.apply, parsedKeywords: parsed.length, changes, unchanged, unmatchedKeywords };
}
