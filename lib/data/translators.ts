import { FeaturedSource, Prisma, TranslationStatus } from "@prisma/client";

import {
  AUTO_FEATURED_LIMIT,
  AUTO_FEATURED_RECALC_MIN_INTERVAL_MS,
  DEFAULT_AUTO_FEATURED_WINDOW_DAYS,
  APP_SETTING_KEYS,
} from "@/lib/constants";
import { logWarn } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { assessTranslatorIndexingEligibility } from "@/lib/indexing-eligibility";
import { getAppBaseUrl } from "@/lib/env";
import { getTranslatorListingSafe, listedTranslatorWhere } from "@/lib/seo/translator-listing";
import {
  getSearchIndexing,
  getSearchIndexingMap,
  searchIndexingFor,
  type SearchIndexingStatus,
} from "@/lib/seo/search-indexing";
import { parseTranslatorPage } from "@/lib/translator-page";
import { deleteStoredShareImage, ensureTranslatorShareImageById } from "@/lib/share-images";
import { ensureUniqueTranslatorSlug } from "@/lib/slug";
import { getAppSettings } from "@/lib/settings";
import { assertGrowthTranslatorActivationReady, isGrowthManagedTranslator } from "@/lib/growth/translator/activation";
import {
  invalidatePublicTranslatorCaches,
  registerPublicTranslatorCacheInvalidator,
} from "@/lib/data/translator-cache-invalidation";
import {
  assertNoEmDash,
  sanitizeGeneratedString,
  sanitizeGeneratedText,
} from "@/lib/text-sanitizer";
import {
  buildAdminTranslatorWhere,
  getEditorialReadiness,
  type AdminTranslatorFilters,
} from "@/lib/translator-editorial-data";
import type {
  AdminTranslatorDashboard,
  AdminTranslatorDashboardSummary,
  AutoFeaturedTranslatorSummary,
  DiscoveryQuery,
  DiscoveryResult,
  PublicTranslator,
  RuntimeTranslator,
  TranslatorListItem,
  TranslatorEditorialDraft,
  TranslatorUpsertInput,
  UsageSeriesPoint,
} from "@/lib/types";
import { translatorEditorialCandidateSchema } from "@/lib/validators";

export { getAdminTranslatorIdsForBulk, getEditorialReadiness } from "@/lib/translator-editorial-data";
export type { AdminTranslatorFilters, EditorialStatus } from "@/lib/translator-editorial-data";

const TRANSLATION_SUCCESS_RECALC_THROTTLE_MS = 60_000;
const PUBLIC_CATEGORY_CACHE_TTL_MS = 60_000;
const FEATURED_TRANSLATOR_CACHE_TTL_MS = 30_000;
const SEARCH_SUGGESTION_CACHE_TTL_MS = 15_000;
const SEARCH_SUGGESTION_CACHE_MAX_ENTRIES = 120;
const RUNTIME_TRANSLATOR_CACHE_TTL_MS = 20_000;

let autoFeaturedRecalcInFlight: Promise<void> | null = null;
let lastTranslationSuccessRecalcAttemptAt = 0;
let canUseFeaturedRankOrder = true;
let publicCategoriesCache:
  | {
      expiresAt: number;
      value: Awaited<ReturnType<typeof fetchPublicCategoriesFromDb>>;
    }
  | null = null;
let publicCategoriesInFlight: Promise<Awaited<ReturnType<typeof fetchPublicCategoriesFromDb>>> | null = null;
const featuredTranslatorCache = new Map<
  string,
  {
    expiresAt: number;
    value: PublicTranslator[];
  }
>();
const featuredTranslatorInFlight = new Map<string, Promise<PublicTranslator[]>>();
const searchSuggestionCache = new Map<
  string,
  {
    expiresAt: number;
    value: Awaited<ReturnType<typeof querySearchSuggestionsFromDb>>;
  }
>();
const searchSuggestionInFlight = new Map<
  string,
  Promise<Awaited<ReturnType<typeof querySearchSuggestionsFromDb>>>
>();
const runtimeTranslatorCache = new Map<
  string,
  {
    expiresAt: number;
    value: RuntimeTranslator | null;
  }
>();
const runtimeTranslatorInFlight = new Map<string, Promise<RuntimeTranslator | null>>();

function clearPublicTranslatorCaches() {
  publicCategoriesCache = null;
  publicCategoriesInFlight = null;
  featuredTranslatorCache.clear();
  featuredTranslatorInFlight.clear();
  searchSuggestionCache.clear();
  searchSuggestionInFlight.clear();
  runtimeTranslatorCache.clear();
  runtimeTranslatorInFlight.clear();
}

registerPublicTranslatorCacheInvalidator(clearPublicTranslatorCaches);
export { invalidatePublicTranslatorCaches } from "@/lib/data/translator-cache-invalidation";

function pruneExpiringMap<T>(map: Map<string, { expiresAt: number; value: T }>, now: number) {
  for (const [key, entry] of map.entries()) {
    if (entry.expiresAt <= now) {
      map.delete(key);
    }
  }
}

function pruneSuggestionCacheSize() {
  while (searchSuggestionCache.size > SEARCH_SUGGESTION_CACHE_MAX_ENTRIES) {
    const oldestKey = searchSuggestionCache.keys().next().value;
    if (!oldestKey) {
      break;
    }
    searchSuggestionCache.delete(oldestKey);
  }
}

const publicTranslatorInclude = {
  modes: {
    select: {
      id: true,
      key: true,
      label: true,
      description: true,
      sortOrder: true,
    },
    orderBy: { sortOrder: "asc" as const },
  },
  examples: {
    select: {
      id: true,
      label: true,
      value: true,
      sortOrder: true,
    },
    orderBy: { sortOrder: "asc" as const },
  },
  editorialContent: true,
  editorialLists: { orderBy: [{ kind: "asc" as const }, { sortOrder: "asc" as const }] },
  editorialExamples: { orderBy: { sortOrder: "asc" as const } },
  editorialFaqs: { orderBy: { sortOrder: "asc" as const } },
  editorialDrafts: {
    where: {
      status: "PUBLISHED" as const,
      reviewedById: { not: null },
      reviewedAt: { not: null },
      publishedAt: { not: null },
    },
    select: { payload: true },
    orderBy: { publishedAt: "desc" as const },
    take: 1,
  },
  primaryCategory: {
    select: {
      id: true,
      name: true,
      slug: true,
    },
  },
  categories: {
    include: {
      category: {
        select: {
          id: true,
          name: true,
          slug: true,
        },
      },
    },
    orderBy: [{ sortOrder: "asc" as const }, { category: { sortOrder: "asc" as const } }],
  },
};

interface EditorialRelations {
  editorialContent?: { about: string | null; whatItDoes: string | null; differenceDescription: string | null } | null;
  editorialLists: Array<{ kind: string; content: string; sortOrder?: number }>;
  editorialExamples: Array<{ contextTitle?: string | null; originalText: string; transformedText: string; sortOrder?: number }>;
  editorialFaqs: Array<{ question: string; answer: string; sortOrder?: number }>;
}

function currentEditorialDraft(translator: EditorialRelations): TranslatorEditorialDraft {
  const ordered = <T extends { sortOrder?: number }>(items: T[]) =>
    [...items].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
  return {
    about: translator.editorialContent?.about || "",
    whatItDoes: translator.editorialContent?.whatItDoes || "",
    differenceDescription: translator.editorialContent?.differenceDescription || "",
    bestUses: ordered(translator.editorialLists).filter((item) => item.kind === "BEST_USE").map((item) => item.content),
    howToUse: ordered(translator.editorialLists).filter((item) => item.kind === "HOW_TO_USE").map((item) => item.content),
    tips: ordered(translator.editorialLists).filter((item) => item.kind === "TIP").map((item) => item.content),
    examples: ordered(translator.editorialExamples).map((item) => ({
      contextTitle: item.contextTitle || "",
      originalText: item.originalText,
      transformedText: item.transformedText,
    })),
    faq: ordered(translator.editorialFaqs).map((item) => ({ question: item.question, answer: item.answer })),
  };
}

function reviewedDraftFromPayload(payload: Prisma.JsonValue | undefined) {
  const parsed = translatorEditorialCandidateSchema.safeParse(payload);
  return parsed.success ? parsed.data : null;
}

/** True when the reviewed published editorial draft carries valid unique page blocks. */
function payloadHasUniquePage(payload: Prisma.JsonValue | undefined) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  return parseTranslatorPage((payload as { page?: unknown }).page) !== null;
}

type MapPublicTranslatorOptions = { searchIndexingStatus?: SearchIndexingStatus };

function mapPublicTranslator(
  translator: Prisma.TranslatorGetPayload<{ include: typeof publicTranslatorInclude }>,
  // Also used directly as an Array.map callback, so ignore a numeric index here.
  options?: MapPublicTranslatorOptions | number,
): PublicTranslator {
  const searchIndexingStatus =
    (typeof options === "object" && options?.searchIndexingStatus) || "NOINDEX";
  const editorialReadiness = getEditorialReadiness({
    content: translator.editorialContent,
    lists: translator.editorialLists,
    examples: translator.editorialExamples,
    faqs: translator.editorialFaqs,
  });
  const indexingEligibility = assessTranslatorIndexingEligibility({
    isActive: translator.isActive,
    archivedAt: translator.archivedAt,
    slug: translator.slug,
    currentEditorial: currentEditorialDraft(translator),
    latestReviewedPublishedDraft: reviewedDraftFromPayload(translator.editorialDrafts[0]?.payload),
    searchIndexingStatus,
    hasUniquePage: payloadHasUniquePage(translator.editorialDrafts[0]?.payload),
  });

  return {
    id: translator.id,
    name: translator.name,
    slug: translator.slug,
    title: translator.title,
    subtitle: translator.subtitle,
    shortDescription: translator.shortDescription,
    sourceLabel: translator.sourceLabel,
    targetLabel: translator.targetLabel,
    seoTitle: translator.seoTitle,
    seoDescription: translator.seoDescription,
    isFeatured: translator.isFeatured,
    iconName: translator.iconName,
    showModeSelector: translator.showModeSelector,
    showSwap: translator.showSwap,
    showExamples: translator.showExamples,
    shareImagePath: translator.shareImagePath,
    shareImageUpdatedAt: translator.shareImageUpdatedAt
      ? translator.shareImageUpdatedAt.toISOString()
      : null,
    primaryCategory: translator.primaryCategory,
    categories: translator.categories.map((item) => item.category),
    modes: translator.modes,
    examples: translator.examples,
    editorial: {
      about: translator.editorialContent?.about || null,
      whatItDoes: translator.editorialContent?.whatItDoes || null,
      differenceDescription: translator.editorialContent?.differenceDescription || null,
      bestUses: translator.editorialLists.filter((item) => item.kind === "BEST_USE"),
      howToUse: translator.editorialLists.filter((item) => item.kind === "HOW_TO_USE"),
      tips: translator.editorialLists.filter((item) => item.kind === "TIP"),
      examples: translator.editorialExamples,
      faq: translator.editorialFaqs,
    },
    editorialStatus: editorialReadiness.status,
    indexingEligibility,
  };
}

function discoveryWhere(query: Pick<DiscoveryQuery, "q" | "category">): Prisma.TranslatorWhereInput {
  const where: Prisma.TranslatorWhereInput = {
    isActive: true,
    archivedAt: null,
  };

  if (query.q) {
    where.OR = [
      { name: { contains: query.q, mode: "insensitive" } },
      { slug: { contains: query.q, mode: "insensitive" } },
      { shortDescription: { contains: query.q, mode: "insensitive" } },
      {
        categories: {
          some: {
            category: {
              name: { contains: query.q, mode: "insensitive" },
            },
          },
        },
      },
    ];
  }

  if (query.category) {
    where.categories = {
      some: {
        category: {
          slug: query.category,
          isActive: true,
          archivedAt: null,
        },
      },
    };
  }

  return where;
}

interface AutoFeaturedCandidate {
  translatorId: string;
  name: string;
  slug: string;
  sortOrder: number;
  successCount: number;
  recentSuccessCount: number;
  totalTokens: number;
  lastSuccessAt: Date | null;
}

function isMissingFeaturedRankError(error: unknown) {
  if (!(error instanceof Error)) {
    return false;
  }

  return /featuredrank/i.test(error.message) && /(does not exist|unknown column|P2022)/i.test(error.message);
}

async function getAutoFeaturedCandidates(
  windowDays: number,
  limit = AUTO_FEATURED_LIMIT,
): Promise<AutoFeaturedCandidate[]> {
  const now = Date.now();
  const from = new Date(now - windowDays * 24 * 60 * 60 * 1000);
  const recentDays = Math.min(7, Math.max(1, windowDays));
  const recentFrom = new Date(now - recentDays * 24 * 60 * 60 * 1000);

  const [translators, successUsage, recentUsage] = await Promise.all([
    prisma.translator.findMany({
      where: {
        isActive: true,
        archivedAt: null,
      },
      select: {
        id: true,
        name: true,
        slug: true,
        sortOrder: true,
      },
    }),
    prisma.translationLog.groupBy({
      by: ["translatorId"],
      where: {
        status: TranslationStatus.SUCCESS,
        createdAt: { gte: from },
      },
      _count: { _all: true },
      _sum: { totalTokens: true },
      _max: { createdAt: true },
    }),
    prisma.translationLog.groupBy({
      by: ["translatorId"],
      where: {
        status: TranslationStatus.SUCCESS,
        createdAt: { gte: recentFrom },
      },
      _count: { _all: true },
    }),
  ]);

  const usageMap = new Map(
    successUsage.map((item) => [
      item.translatorId,
      {
        successCount: item._count._all,
        totalTokens: item._sum.totalTokens || 0,
        lastSuccessAt: item._max.createdAt || null,
      },
    ]),
  );

  const recentMap = new Map(recentUsage.map((item) => [item.translatorId, item._count._all]));

  const ranked = translators
    .map((translator) => {
      const usage = usageMap.get(translator.id);
      return {
        translatorId: translator.id,
        name: translator.name,
        slug: translator.slug,
        sortOrder: translator.sortOrder,
        successCount: usage?.successCount || 0,
        recentSuccessCount: recentMap.get(translator.id) || 0,
        totalTokens: usage?.totalTokens || 0,
        lastSuccessAt: usage?.lastSuccessAt || null,
      };
    })
    .sort((a, b) => {
      if (b.successCount !== a.successCount) return b.successCount - a.successCount;
      if (b.recentSuccessCount !== a.recentSuccessCount) return b.recentSuccessCount - a.recentSuccessCount;
      if (b.totalTokens !== a.totalTokens) return b.totalTokens - a.totalTokens;
      if (a.lastSuccessAt && b.lastSuccessAt) {
        const diff = b.lastSuccessAt.getTime() - a.lastSuccessAt.getTime();
        if (diff !== 0) return diff;
      } else if (a.lastSuccessAt || b.lastSuccessAt) {
        return a.lastSuccessAt ? -1 : 1;
      }
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      return a.slug.localeCompare(b.slug);
    });

  return ranked.slice(0, limit);
}

export async function recalculateAutoFeaturedTranslators(options?: {
  windowDays?: number;
  force?: boolean;
  source?: "manual" | "automatic";
}) {
  const settings = await getAppSettings();
  const autoEnabled = settings.autoFeaturedEnabled;

  if (!autoEnabled && !options?.force) {
    return {
      updated: false,
      reason: "AUTO_DISABLED",
      windowDays: settings.autoFeaturedWindowDays,
      featured: [] as AutoFeaturedTranslatorSummary[],
    };
  }

  const windowDays = Math.max(1, options?.windowDays || settings.autoFeaturedWindowDays);
  const candidates = await getAutoFeaturedCandidates(windowDays, AUTO_FEATURED_LIMIT);
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await tx.translator.updateMany({
      where: {
        archivedAt: null,
      },
      data: {
        isFeatured: false,
        featuredRank: null,
      },
    });

    for (const [index, candidate] of candidates.entries()) {
      await tx.translator.update({
        where: { id: candidate.translatorId },
        data: {
          isFeatured: true,
          featuredRank: index + 1,
          featuredSource: FeaturedSource.AUTO,
        },
      });
    }

    await tx.appSetting.upsert({
      where: { key: APP_SETTING_KEYS.AUTO_FEATURED_LAST_RECALCULATED_AT },
      update: { value: now.toISOString() },
      create: { key: APP_SETTING_KEYS.AUTO_FEATURED_LAST_RECALCULATED_AT, value: now.toISOString() },
    });
  });

  invalidatePublicTranslatorCaches();

  return {
    updated: true,
    windowDays,
    featured: candidates.map((candidate, index) => ({
      translatorId: candidate.translatorId,
      name: candidate.name,
      slug: candidate.slug,
      rank: index + 1,
      successCount: candidate.successCount,
      recentSuccessCount: candidate.recentSuccessCount,
      totalTokens: candidate.totalTokens,
    })),
  };
}

export async function maybeRecalculateAutoFeaturedTranslators(source: "translation-success" | "settings-save" | "daily-featured-recalculation") {
  const now = Date.now();
  if (
    source === "translation-success" &&
    now - lastTranslationSuccessRecalcAttemptAt < TRANSLATION_SUCCESS_RECALC_THROTTLE_MS
  ) {
    return;
  }

  if (source === "translation-success") {
    lastTranslationSuccessRecalcAttemptAt = now;
  }

  if (autoFeaturedRecalcInFlight) {
    await autoFeaturedRecalcInFlight;
    return;
  }

  autoFeaturedRecalcInFlight = (async () => {
    const settings = await getAppSettings();
    if (!settings.autoFeaturedEnabled) {
      return;
    }

    const lastTimestamp = settings.autoFeaturedLastRecalculatedAt
      ? Date.parse(settings.autoFeaturedLastRecalculatedAt)
      : NaN;

    if (Number.isFinite(lastTimestamp) && Date.now() - lastTimestamp < AUTO_FEATURED_RECALC_MIN_INTERVAL_MS) {
      return;
    }

    try {
      await recalculateAutoFeaturedTranslators({
        source: source === "settings-save" ? "manual" : "automatic",
        windowDays: settings.autoFeaturedWindowDays || DEFAULT_AUTO_FEATURED_WINDOW_DAYS,
        force: true,
      });
    } catch (error) {
      logWarn("auto_featured_recalc_failed", "Auto-featured recalculation failed.", {
        source,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  })();

  try {
    await autoFeaturedRecalcInFlight;
  } finally {
    autoFeaturedRecalcInFlight = null;
  }
}

export async function getAutoFeaturedSummary(windowDays?: number): Promise<AutoFeaturedTranslatorSummary[]> {
  const settings = await getAppSettings();
  const effectiveWindow = Math.max(1, windowDays || settings.autoFeaturedWindowDays);
  let current: Array<{
    id: string;
    name: string;
    slug: string;
    featuredRank: number | null;
  }> = [];

  try {
    current = await prisma.translator.findMany({
      where: {
        archivedAt: null,
        isActive: true,
        isFeatured: true,
        featuredSource: FeaturedSource.AUTO,
      },
      select: {
        id: true,
        name: true,
        slug: true,
        featuredRank: true,
      },
      orderBy: [{ featuredRank: "asc" }, { sortOrder: "asc" }, { updatedAt: "desc" }],
      take: AUTO_FEATURED_LIMIT,
    });
  } catch (error) {
    if (isMissingFeaturedRankError(error)) {
      canUseFeaturedRankOrder = false;
      logWarn("auto_featured_summary_disabled", "Falling back because featuredRank is unavailable.", {
        error: error instanceof Error ? error.message : String(error),
      });
      return [];
    }
    throw error;
  }

  if (!current.length) {
    return [];
  }

  const from = new Date(Date.now() - effectiveWindow * 24 * 60 * 60 * 1000);
  const recentFrom = new Date(Date.now() - Math.min(7, effectiveWindow) * 24 * 60 * 60 * 1000);
  const ids = current.map((item) => item.id);

  const [usage, recent] = await Promise.all([
    prisma.translationLog.groupBy({
      by: ["translatorId"],
      where: {
        translatorId: { in: ids },
        status: TranslationStatus.SUCCESS,
        createdAt: { gte: from },
      },
      _count: { _all: true },
      _sum: { totalTokens: true },
    }),
    prisma.translationLog.groupBy({
      by: ["translatorId"],
      where: {
        translatorId: { in: ids },
        status: TranslationStatus.SUCCESS,
        createdAt: { gte: recentFrom },
      },
      _count: { _all: true },
    }),
  ]);

  const usageMap = new Map(
    usage.map((item) => [item.translatorId, { count: item._count._all, tokens: item._sum.totalTokens || 0 }]),
  );
  const recentMap = new Map(recent.map((item) => [item.translatorId, item._count._all]));

  return current.map((item, index) => ({
    translatorId: item.id,
    name: item.name,
    slug: item.slug,
    rank: item.featuredRank || index + 1,
    successCount: usageMap.get(item.id)?.count || 0,
    recentSuccessCount: recentMap.get(item.id) || 0,
    totalTokens: usageMap.get(item.id)?.tokens || 0,
  }));
}

async function fetchPublicCategoriesFromDb() {
  return prisma.category.findMany({
    where: {
      isActive: true,
      archivedAt: null,
    },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      sortOrder: true,
      iconKey: true,
      seoTitle: true,
      seoDescription: true,
    },
  });
}

export async function getPublicCategories() {
  const now = Date.now();
  if (publicCategoriesCache && publicCategoriesCache.expiresAt > now) {
    return publicCategoriesCache.value;
  }

  if (publicCategoriesInFlight) {
    return publicCategoriesInFlight;
  }

  const task = fetchPublicCategoriesFromDb()
    .then((rows) => {
      publicCategoriesCache = {
        value: rows,
        expiresAt: Date.now() + PUBLIC_CATEGORY_CACHE_TTL_MS,
      };
      return rows;
    })
    .finally(() => {
      if (publicCategoriesInFlight === task) {
        publicCategoriesInFlight = null;
      }
    });

  publicCategoriesInFlight = task;
  return task;
}

export async function getDiscoveryResult(query: DiscoveryQuery): Promise<DiscoveryResult> {
  const where: Prisma.TranslatorWhereInput = { AND: [discoveryWhere(query), await listedTranslatorWhere()] };

  const [total, translators, categories] = await Promise.all([
    prisma.translator.count({ where }),
    prisma.translator.findMany({
      where,
      include: publicTranslatorInclude,
      orderBy: [{ isFeatured: "desc" }, { sortOrder: "asc" }, { updatedAt: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    getPublicCategories(),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / query.pageSize));

  return {
    translators: translators.map(mapPublicTranslator),
    total,
    page: query.page,
    pageSize: query.pageSize,
    totalPages,
    categories,
    q: query.q,
    category: query.category,
  };
}

async function querySearchSuggestionsFromDb(query: string, limit: number) {
  const listed = await listedTranslatorWhere();
  const rows = await prisma.translator.findMany({
    where: {
      isActive: true,
      archivedAt: null,
      ...listed,
      OR: [
        { name: { contains: query, mode: "insensitive" } },
        { slug: { contains: query, mode: "insensitive" } },
        { shortDescription: { contains: query, mode: "insensitive" } },
        {
          categories: {
            some: {
              category: {
                name: { contains: query, mode: "insensitive" },
              },
            },
          },
        },
      ],
    },
    select: {
      id: true,
      name: true,
      slug: true,
      shortDescription: true,
      primaryCategory: {
        select: {
          name: true,
          slug: true,
        },
      },
    },
    orderBy: [{ isFeatured: "desc" }, { sortOrder: "asc" }, { updatedAt: "desc" }],
    take: limit,
  });

  return rows.map((item) => ({
    id: item.id,
    name: item.name,
    slug: item.slug,
    shortDescription: item.shortDescription,
    categoryName: item.primaryCategory?.name || null,
    categorySlug: item.primaryCategory?.slug || null,
  }));
}

export async function getSearchSuggestions(query: string, limit = 8) {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return [];
  }

  const cacheKey = `${limit}:${normalizedQuery}`;
  const now = Date.now();

  pruneExpiringMap(searchSuggestionCache, now);
  const cached = searchSuggestionCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const inFlight = searchSuggestionInFlight.get(cacheKey);
  if (inFlight) {
    return inFlight;
  }

  const task = querySearchSuggestionsFromDb(normalizedQuery, limit)
    .then((rows) => {
      searchSuggestionCache.set(cacheKey, {
        value: rows,
        expiresAt: Date.now() + SEARCH_SUGGESTION_CACHE_TTL_MS,
      });
      pruneSuggestionCacheSize();
      return rows;
    })
    .finally(() => {
      searchSuggestionInFlight.delete(cacheKey);
    });

  searchSuggestionInFlight.set(cacheKey, task);
  return task;
}

export async function getFeaturedPublicTranslators(limit = 6): Promise<PublicTranslator[]> {
  const settings = await getAppSettings();
  const cacheKey = `${limit}:${settings.autoFeaturedEnabled ? "auto" : "manual"}:${canUseFeaturedRankOrder ? "rank" : "fallback"}`;
  const now = Date.now();
  const cached = featuredTranslatorCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const existingTask = featuredTranslatorInFlight.get(cacheKey);
  if (existingTask) {
    return existingTask;
  }

  const task = (async () => {
  const fallbackOrder: Prisma.TranslatorOrderByWithRelationInput[] = [{ sortOrder: "asc" }, { updatedAt: "desc" }];
  const preferredOrder: Prisma.TranslatorOrderByWithRelationInput[] =
    settings.autoFeaturedEnabled && canUseFeaturedRankOrder
      ? [{ featuredRank: "asc" }, ...fallbackOrder]
      : fallbackOrder;

  let translators: Prisma.TranslatorGetPayload<{ include: typeof publicTranslatorInclude }>[] = [];
  const listed = await listedTranslatorWhere();
  try {
    translators = await prisma.translator.findMany({
      where: {
        isActive: true,
        isFeatured: true,
        archivedAt: null,
        ...listed,
      },
      include: publicTranslatorInclude,
      orderBy: preferredOrder,
      take: limit,
    });
  } catch (error) {
    if (settings.autoFeaturedEnabled && canUseFeaturedRankOrder && isMissingFeaturedRankError(error)) {
      canUseFeaturedRankOrder = false;
      logWarn(
        "featured_rank_order_unavailable",
        "Public featured ordering fallback activated because featuredRank is unavailable.",
        { error: error instanceof Error ? error.message : String(error) },
      );
      translators = await prisma.translator.findMany({
        where: {
          isActive: true,
          isFeatured: true,
          archivedAt: null,
          ...listed,
        },
        include: publicTranslatorInclude,
        orderBy: fallbackOrder,
        take: limit,
      });
    } else {
      throw error;
    }
  }

    const mapped = translators.map(mapPublicTranslator);
    featuredTranslatorCache.set(cacheKey, {
      value: mapped,
      expiresAt: Date.now() + FEATURED_TRANSLATOR_CACHE_TTL_MS,
    });
    return mapped;
  })().finally(() => {
    featuredTranslatorInFlight.delete(cacheKey);
  });

  featuredTranslatorInFlight.set(cacheKey, task);
  return task;
}

export async function getNewestPublicTranslators(limit = 3): Promise<PublicTranslator[]> {
  const rows = await prisma.translator.findMany({
    where: {
      isActive: true,
      archivedAt: null,
      ...(await listedTranslatorWhere()),
    },
    include: publicTranslatorInclude,
    orderBy: [{ createdAt: "desc" }, { updatedAt: "desc" }],
    take: Math.max(1, limit),
  });

  return rows.map(mapPublicTranslator);
}

export async function getIndexableTranslatorSlugsForSitemap() {
  const rows = await prisma.translator.findMany({
    where: {
      isActive: true,
      archivedAt: null,
      slug: {
        not: "",
      },
    },
    include: publicTranslatorInclude,
    orderBy: [{ updatedAt: "desc" }],
  });

  // Only translators chosen for indexing (INDEXED) that have a published unique
  // page are offered to Google; see lib/seo/search-indexing.ts.
  const decisions = await getSearchIndexingMap();

  return rows
    .map((row) => ({
      row,
      eligibility: mapPublicTranslator(row, {
        searchIndexingStatus: searchIndexingFor(decisions, row.id).status,
      }).indexingEligibility,
    }))
    .filter(({ eligibility }) => eligibility.newVersionIndexable)
    .map(({ row }) => ({ slug: row.slug, updatedAt: row.updatedAt }));
}

export async function getTranslatorIndexingImpactReport(
  database: Pick<Prisma.TransactionClient, "translator"> = prisma,
  reportBaseUrl: URL = getAppBaseUrl(),
) {
  const rows = await database.translator.findMany({
    where: { isActive: true, archivedAt: null, slug: { not: "" } },
    include: publicTranslatorInclude,
    orderBy: [{ slug: "asc" }],
  });

  const decisions = await getSearchIndexingMap();

  return rows.map((row) => {
    const eligibility = mapPublicTranslator(row, {
      searchIndexingStatus: searchIndexingFor(decisions, row.id).status,
    }).indexingEligibility;
    return {
      slug: row.slug,
      url: new URL(`/translators/${row.slug}`, reportBaseUrl).toString(),
      deployedBaselineIndexable: eligibility.deployedBaselineIndexable,
      deployedBaselineRobotsIndexable: eligibility.deployedBaselineRobotsIndexable,
      newVersionIndexable: eligibility.newVersionIndexable,
      strictReviewIndexable: eligibility.strictReviewIndexable,
      currentVersionReviewed: eligibility.currentVersionReviewed,
      newVersionExclusionReasonCodes: eligibility.newVersionExclusionReasonCodes,
      strictReviewExclusionReasonCodes: eligibility.strictReviewExclusionReasonCodes,
      reasonDetails: eligibility.reasons,
    };
  });
}

/**
 * Deterministic "ring" of neighbours: translators in the same category are
 * ordered by slug and each page links to the next `limit` entries, wrapping
 * around. Every translator therefore receives the same number of internal
 * links, instead of the same few "featured" pages being linked from everywhere.
 */
export function pickRingNeighbourIds(orderedIds: string[], currentId: string, limit: number): string[] {
  const index = orderedIds.indexOf(currentId);
  if (index < 0 || orderedIds.length < 2) return [];
  const count = Math.min(limit, orderedIds.length - 1);
  const result: string[] = [];
  for (let step = 1; step <= count; step += 1) {
    result.push(orderedIds[(index + step) % orderedIds.length]);
  }
  return result;
}

export async function getRelatedPublicTranslators(params: {
  currentTranslatorId: string;
  categorySlug?: string | null;
  limit?: number;
}): Promise<PublicTranslator[]> {
  const limit = Math.max(1, params.limit || 3);
  const categoryFilter: Prisma.TranslatorWhereInput = params.categorySlug
    ? {
        categories: {
          some: { category: { slug: params.categorySlug, isActive: true, archivedAt: null } },
        },
      }
    : {};

  const listed = await listedTranslatorWhere();
  const ring = await prisma.translator.findMany({
    where: { isActive: true, archivedAt: null, slug: { not: "" }, ...categoryFilter, ...listed },
    select: { id: true },
    orderBy: [{ slug: "asc" }],
  });
  const neighbourIds = pickRingNeighbourIds(
    ring.map((row) => row.id),
    params.currentTranslatorId,
    limit,
  );

  if (neighbourIds.length >= limit) {
    const rows = await prisma.translator.findMany({
      where: { id: { in: neighbourIds }, isActive: true, archivedAt: null },
      include: publicTranslatorInclude,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const ordered = neighbourIds.map((id) => byId.get(id)).filter((row): row is NonNullable<typeof row> => Boolean(row));
    if (ordered.length >= limit) return ordered.map(mapPublicTranslator);
  }

  const existingIds = new Set<string>([params.currentTranslatorId, ...neighbourIds]);
  const fallbackRows = await prisma.translator.findMany({
    where: { AND: [{ id: { notIn: Array.from(existingIds) } }, listed], isActive: true, archivedAt: null },
    include: publicTranslatorInclude,
    orderBy: [{ isFeatured: "desc" }, { sortOrder: "asc" }, { updatedAt: "desc" }],
    take: limit,
  });
  const neighbourRows = neighbourIds.length
    ? await prisma.translator.findMany({
        where: { id: { in: neighbourIds }, isActive: true, archivedAt: null },
        include: publicTranslatorInclude,
      })
    : [];

  return [...neighbourRows, ...fallbackRows].slice(0, limit).map(mapPublicTranslator);
}

export async function getPublicTranslatorBySlug(slug: string): Promise<PublicTranslator | null> {
  const translator = await prisma.translator.findFirst({
    where: {
      slug,
      archivedAt: null,
      isActive: true,
    },
    include: publicTranslatorInclude,
  });

  if (!translator) return null;
  const { status } = await getSearchIndexing(translator.id);
  return mapPublicTranslator(translator, { searchIndexingStatus: status });
}

export async function getDefaultPublicTranslator(): Promise<PublicTranslator | null> {
  const settings = await getAppSettings();

  const bySlug = await getPublicTranslatorBySlug(settings.defaultTranslatorSlug);
  if (bySlug) {
    return bySlug;
  }

  const fallback = await prisma.translator.findFirst({
    where: {
      isActive: true,
      archivedAt: null,
    },
    include: publicTranslatorInclude,
    orderBy: [{ sortOrder: "asc" }, { updatedAt: "desc" }],
  });

  if (!fallback) return null;
  const { status } = await getSearchIndexing(fallback.id);
  return mapPublicTranslator(fallback, { searchIndexingStatus: status });
}

async function queryRuntimeTranslatorBySlug(slug: string): Promise<RuntimeTranslator | null> {
  const translator = await prisma.translator.findUnique({
    where: { slug },
    select: {
      id: true,
      slug: true,
      promptSystem: true,
      promptInstructions: true,
      modelOverride: true,
      showModeSelector: true,
      isActive: true,
      archivedAt: true,
      modes: {
        select: {
          key: true,
          label: true,
          instruction: true,
        },
        orderBy: { sortOrder: "asc" },
      },
    },
  });

  if (!translator || !translator.isActive || translator.archivedAt) {
    return null;
  }

  return {
    id: translator.id,
    slug: translator.slug,
    promptSystem: translator.promptSystem,
    promptInstructions: translator.promptInstructions,
    modelOverride: translator.modelOverride,
    showModeSelector: translator.showModeSelector,
    modes: translator.modes,
  };
}

export async function getRuntimeTranslatorBySlug(slug: string): Promise<RuntimeTranslator | null> {
  const normalizedSlug = slug.trim().toLowerCase();
  if (!normalizedSlug) {
    return null;
  }

  const now = Date.now();
  const cached = runtimeTranslatorCache.get(normalizedSlug);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const existingTask = runtimeTranslatorInFlight.get(normalizedSlug);
  if (existingTask) {
    return existingTask;
  }

  const task = queryRuntimeTranslatorBySlug(normalizedSlug)
    .then((translator) => {
      runtimeTranslatorCache.set(normalizedSlug, {
        value: translator,
        expiresAt: Date.now() + RUNTIME_TRANSLATOR_CACHE_TTL_MS,
      });
      return translator;
    })
    .finally(() => {
      runtimeTranslatorInFlight.delete(normalizedSlug);
    });

  runtimeTranslatorInFlight.set(normalizedSlug, task);
  return task;
}

export async function getDefaultRuntimeTranslator(): Promise<RuntimeTranslator | null> {
  const settings = await getAppSettings();
  const preferred = await getRuntimeTranslatorBySlug(settings.defaultTranslatorSlug);
  if (preferred) {
    return preferred;
  }

  const translator = await prisma.translator.findFirst({
    where: {
      isActive: true,
      archivedAt: null,
    },
    select: {
      id: true,
      slug: true,
      promptSystem: true,
      promptInstructions: true,
      modelOverride: true,
      showModeSelector: true,
      modes: {
        select: {
          key: true,
          label: true,
          instruction: true,
        },
        orderBy: { sortOrder: "asc" },
      },
    },
    orderBy: [{ sortOrder: "asc" }, { updatedAt: "desc" }],
  });

  if (!translator) {
    return null;
  }

  return translator;
}

export async function getAdminTranslatorById(id: string) {
  return prisma.translator.findUnique({
    where: { id },
    include: {
      modes: {
        orderBy: { sortOrder: "asc" },
      },
      examples: {
        orderBy: { sortOrder: "asc" },
      },
      editorialContent: true,
      editorialLists: { orderBy: [{ kind: "asc" }, { sortOrder: "asc" }] },
      editorialExamples: { orderBy: { sortOrder: "asc" } },
      editorialFaqs: { orderBy: { sortOrder: "asc" } },
      categories: {
        include: {
          category: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
        },
        orderBy: [{ sortOrder: "asc" }, { category: { sortOrder: "asc" } }],
      },
    },
  });
}

export async function regenerateTranslatorShareImage(id: string) {
  const translator = await prisma.translator.findUnique({
    where: { id },
    select: { id: true },
  });

  if (!translator) {
    return null;
  }

  return ensureTranslatorShareImageById(id, { force: true });
}

export async function listAdminTranslators(filters: {
  q?: string;
  status?: "all" | "active" | "inactive" | "archived";
  featured?: "all" | "featured" | "non-featured";
  category?: string;
  editorialStatus?: "all" | "incomplete" | "needs-review" | "ready";
  sort?: "updated" | "newest";
}): Promise<TranslatorListItem[]> {
  const where: Prisma.TranslatorWhereInput = {};
  const searchDecisions = await getSearchIndexingMap();

  if (filters.q) {
    where.OR = [
      { name: { contains: filters.q, mode: "insensitive" } },
      { slug: { contains: filters.q, mode: "insensitive" } },
    ];
  }

  if (filters.status === "archived") {
    where.archivedAt = { not: null };
  } else if (filters.status === "active") {
    where.archivedAt = null;
    where.isActive = true;
  } else if (filters.status === "inactive") {
    where.archivedAt = null;
    where.isActive = false;
  }

  if (filters.featured === "featured") {
    where.isFeatured = true;
  } else if (filters.featured === "non-featured") {
    where.isFeatured = false;
  }

  if (filters.category) {
    where.categories = {
      some: {
        category: {
          slug: filters.category,
        },
      },
    };
  }

  const orderBy: Prisma.TranslatorOrderByWithRelationInput[] =
    filters.sort === "newest"
      ? [{ createdAt: "desc" }, { updatedAt: "desc" }]
      : [{ updatedAt: "desc" }, { sortOrder: "asc" }];

  const rows = await prisma.translator.findMany({
    where,
    select: {
      id: true,
      name: true,
      slug: true,
      isActive: true,
      isFeatured: true,
      featuredRank: true,
      featuredSource: true,
      shareImagePath: true,
      shareImageUpdatedAt: true,
      archivedAt: true,
      updatedAt: true,
      sortOrder: true,
      categories: {
        select: {
          category: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
        },
      },
      editorialContent: {
        select: { about: true, whatItDoes: true, differenceDescription: true, updatedAt: true },
      },
      editorialLists: { select: { content: true, kind: true, sortOrder: true } },
      editorialExamples: { select: { contextTitle: true, originalText: true, transformedText: true, sortOrder: true } },
      editorialFaqs: { select: { question: true, answer: true, sortOrder: true } },
      editorialDrafts: {
        where: { status: "PUBLISHED", reviewedById: { not: null }, reviewedAt: { not: null }, publishedAt: { not: null } },
        select: { payload: true }, orderBy: { publishedAt: "desc" }, take: 1,
      },
    },
    orderBy,
  });

  const mappedRows = rows.map((row) => {
    const editorialReadiness = getEditorialReadiness({
      content: row.editorialContent,
      lists: row.editorialLists,
      examples: row.editorialExamples,
      faqs: row.editorialFaqs,
    });
    const editorialUpdatedAt = [
      row.editorialContent?.updatedAt,
      row.updatedAt,
    ].filter(Boolean).sort((a, b) => b!.getTime() - a!.getTime())[0] || null;

    const eligibility = assessTranslatorIndexingEligibility({
      isActive: row.isActive,
      archivedAt: row.archivedAt,
      slug: row.slug,
      currentEditorial: currentEditorialDraft(row),
      latestReviewedPublishedDraft: reviewedDraftFromPayload(row.editorialDrafts[0]?.payload),
      searchIndexingStatus: searchIndexingFor(searchDecisions, row.id).status,
      hasUniquePage: payloadHasUniquePage(row.editorialDrafts[0]?.payload),
    });
    return {
    ...row,
    categories: row.categories.map((item) => item.category),
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
    shareImageUpdatedAt: row.shareImageUpdatedAt ? row.shareImageUpdatedAt.toISOString() : null,
      editorialStatus: editorialReadiness.status,
      editorialExampleCount: row.editorialExamples.length,
      editorialFaqCount: row.editorialFaqs.length,
      editorialWordCount: editorialReadiness.wordCount,
      editorialUpdatedAt: editorialUpdatedAt ? editorialUpdatedAt.toISOString() : null,
      editorialCompletionPercent: editorialReadiness.completionPercent,
      editorialMissing: editorialReadiness.missing,
      indexableCandidate: eligibility.newVersionIndexable,
      currentVersionReviewed: eligibility.currentVersionReviewed,
    };
  });

  if (filters.editorialStatus && filters.editorialStatus !== "all") {
    const expected = filters.editorialStatus === "needs-review" ? "NEEDS_REVIEW" : filters.editorialStatus.toUpperCase();
    return mappedRows.filter((row) => row.editorialStatus === expected);
  }

  return mappedRows;
}

const adminEditorialAuditSelect = {
  id: true,
  slug: true,
  isActive: true,
  archivedAt: true,
  editorialContent: { select: { about: true, whatItDoes: true, differenceDescription: true, updatedAt: true } },
  editorialLists: { select: { content: true, kind: true, sortOrder: true } },
  editorialExamples: { select: { contextTitle: true, originalText: true, transformedText: true, sortOrder: true } },
  editorialFaqs: { select: { question: true, answer: true, sortOrder: true } },
  editorialDrafts: {
    where: { status: "PUBLISHED" as const, reviewedById: { not: null }, reviewedAt: { not: null }, publishedAt: { not: null } },
    select: { payload: true }, orderBy: { publishedAt: "desc" as const }, take: 1,
  },
} as const;

function summarizeAdminEditorialRows(rows: Array<Prisma.TranslatorGetPayload<{ select: typeof adminEditorialAuditSelect }>>): AdminTranslatorDashboardSummary {
  const summary: AdminTranslatorDashboardSummary = {
    total: rows.length,
    active: rows.filter((row) => row.isActive && !row.archivedAt).length,
    inactive: rows.filter((row) => !row.isActive && !row.archivedAt).length,
    ready: 0,
    needsReview: 0,
    incomplete: 0,
    missingAbout: 0,
    missingExamples: 0,
    missingFaq: 0,
    missingTips: 0,
    missingDifference: 0,
  };

  for (const row of rows) {
    const readiness = getEditorialReadiness({
      content: row.editorialContent,
      lists: row.editorialLists,
      examples: row.editorialExamples,
      faqs: row.editorialFaqs,
    });
    if (readiness.status === "READY") summary.ready += 1;
    if (readiness.status === "NEEDS_REVIEW") summary.needsReview += 1;
    if (readiness.status === "INCOMPLETE") summary.incomplete += 1;
    if (readiness.missing.includes("About")) summary.missingAbout += 1;
    if (readiness.missing.includes("Examples")) summary.missingExamples += 1;
    if (readiness.missing.includes("FAQ")) summary.missingFaq += 1;
    if (readiness.missing.includes("Tips")) summary.missingTips += 1;
    if (readiness.missing.includes("Difference description")) summary.missingDifference += 1;
  }

  return summary;
}

export async function getAdminTranslatorDashboard(filters: AdminTranslatorFilters = {}): Promise<AdminTranslatorDashboard> {
  const pageSize = [25, 50, 100].includes(filters.pageSize || 25) ? filters.pageSize || 25 : 25;
  const page = Math.max(1, filters.page || 1);
  const baseWhere = buildAdminTranslatorWhere(filters);
  const searchDecisions = await getSearchIndexingMap();
  const summaryRows = await prisma.translator.findMany({
    where: { archivedAt: null },
    select: adminEditorialAuditSelect,
  });
  const summary = summarizeAdminEditorialRows(summaryRows);

  let where = baseWhere;
  let sortedIds: string[] | null = null;
  if (filters.editorialStatus && filters.editorialStatus !== "all" || filters.indexing && filters.indexing !== "all" || ["editorial", "word-count", "examples", "faq"].includes(filters.sort || "")) {
    const editorialRows = await prisma.translator.findMany({ where: baseWhere, select: adminEditorialAuditSelect });
    const auditedRows = editorialRows.map((row) => ({ row, readiness: getEditorialReadiness({ content: row.editorialContent, lists: row.editorialLists, examples: row.editorialExamples, faqs: row.editorialFaqs }) }));
    const filteredRows = auditedRows.filter(({ row, readiness }) => {
      const editorialMatch = !filters.editorialStatus || filters.editorialStatus === "all" || readiness.status === (filters.editorialStatus === "needs-review" ? "NEEDS_REVIEW" : filters.editorialStatus.toUpperCase());
      const eligibility = assessTranslatorIndexingEligibility({
        isActive: row.isActive, archivedAt: row.archivedAt, slug: row.slug,
        currentEditorial: currentEditorialDraft(row),
        latestReviewedPublishedDraft: reviewedDraftFromPayload(row.editorialDrafts[0]?.payload),
        searchIndexingStatus: searchIndexingFor(searchDecisions, row.id).status,
        hasUniquePage: payloadHasUniquePage(row.editorialDrafts[0]?.payload),
      });
      const indexingMatch = !filters.indexing || filters.indexing === "all" || (filters.indexing === "indexable" ? eligibility.newVersionIndexable : !eligibility.newVersionIndexable);
      return editorialMatch && indexingMatch;
    });
    if (filters.sort === "word-count") filteredRows.sort((a, b) => b.readiness.wordCount - a.readiness.wordCount);
    if (filters.sort === "examples") filteredRows.sort((a, b) => b.row.editorialExamples.length - a.row.editorialExamples.length);
    if (filters.sort === "faq") filteredRows.sort((a, b) => b.row.editorialFaqs.length - a.row.editorialFaqs.length);
    if (filters.sort === "editorial") filteredRows.sort((a, b) => b.readiness.completionPercent - a.readiness.completionPercent);
    sortedIds = filteredRows.map(({ row }) => row.id);
    where = { id: { in: sortedIds } };
  }

  const orderBy: Prisma.TranslatorOrderByWithRelationInput[] =
    filters.sort === "name"
      ? [{ name: "asc" }]
      : filters.sort === "newest"
        ? [{ createdAt: "desc" }, { updatedAt: "desc" }]
        : filters.sort === "editorial" || filters.sort === "word-count" || filters.sort === "examples" || filters.sort === "faq"
          ? [{ updatedAt: "desc" }, { sortOrder: "asc" }]
          : [{ updatedAt: "desc" }, { sortOrder: "asc" }];

  const [totalMatching, rows] = await Promise.all([
    prisma.translator.count({ where }),
    prisma.translator.findMany({
      where,
      select: {
        id: true,
        name: true,
        slug: true,
        isActive: true,
        isFeatured: true,
        featuredRank: true,
        featuredSource: true,
        shareImagePath: true,
        shareImageUpdatedAt: true,
        archivedAt: true,
        updatedAt: true,
        sortOrder: true,
        categories: { select: { category: { select: { id: true, name: true, slug: true } } } },
        editorialContent: { select: { about: true, whatItDoes: true, differenceDescription: true, updatedAt: true } },
        editorialLists: { select: { content: true, kind: true, sortOrder: true } },
        editorialExamples: { select: { contextTitle: true, originalText: true, transformedText: true, sortOrder: true } },
        editorialFaqs: { select: { question: true, answer: true, sortOrder: true } },
        editorialDrafts: {
          where: { status: "PUBLISHED", reviewedById: { not: null }, reviewedAt: { not: null }, publishedAt: { not: null } },
          select: { payload: true }, orderBy: { publishedAt: "desc" }, take: 1,
        },
      },
      orderBy,
      ...(sortedIds ? { skip: 0, take: sortedIds.length } : { skip: (page - 1) * pageSize, take: pageSize }),
    }),
  ]);

  const mappedTranslators = rows.map((row) => {
    const editorialReadiness = getEditorialReadiness({ content: row.editorialContent, lists: row.editorialLists, examples: row.editorialExamples, faqs: row.editorialFaqs });
    const eligibility = assessTranslatorIndexingEligibility({
      isActive: row.isActive, archivedAt: row.archivedAt, slug: row.slug,
      currentEditorial: currentEditorialDraft(row),
      latestReviewedPublishedDraft: reviewedDraftFromPayload(row.editorialDrafts[0]?.payload),
      searchIndexingStatus: searchIndexingFor(searchDecisions, row.id).status,
      hasUniquePage: payloadHasUniquePage(row.editorialDrafts[0]?.payload),
    });
    const editorialUpdatedAt = [row.editorialContent?.updatedAt, row.updatedAt].filter(Boolean).sort((a, b) => b!.getTime() - a!.getTime())[0] || null;
    return {
      ...row,
      categories: row.categories.map((item) => item.category),
      archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
      updatedAt: row.updatedAt.toISOString(),
      shareImageUpdatedAt: row.shareImageUpdatedAt ? row.shareImageUpdatedAt.toISOString() : null,
      editorialStatus: editorialReadiness.status,
      editorialExampleCount: row.editorialExamples.length,
      editorialFaqCount: row.editorialFaqs.length,
      editorialWordCount: editorialReadiness.wordCount,
      editorialUpdatedAt: editorialUpdatedAt ? editorialUpdatedAt.toISOString() : null,
      editorialCompletionPercent: editorialReadiness.completionPercent,
      editorialMissing: editorialReadiness.missing,
      indexableCandidate: eligibility.newVersionIndexable,
      currentVersionReviewed: eligibility.currentVersionReviewed,
    } satisfies TranslatorListItem;
  });

  const translators = sortedIds
    ? sortedIds.slice((page - 1) * pageSize, page * pageSize).map((id) => mappedTranslators.find((row) => row.id === id)).filter(Boolean) as TranslatorListItem[]
    : mappedTranslators;

  return {
    translators,
    summary,
    totalMatching: sortedIds ? sortedIds.length : totalMatching,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil((sortedIds ? sortedIds.length : totalMatching) / pageSize)),
  };
}

export async function getNewestPublicTranslatorsPage(params: { page: number; pageSize: number }) {
  const page = Math.max(1, params.page || 1);
  const pageSize = Math.max(1, params.pageSize || 12);
  const where: Prisma.TranslatorWhereInput = {
    isActive: true,
    archivedAt: null,
    ...(await listedTranslatorWhere()),
  };

  const [total, rows] = await Promise.all([
    prisma.translator.count({ where }),
    prisma.translator.findMany({
      where,
      include: publicTranslatorInclude,
      orderBy: [{ createdAt: "desc" }, { updatedAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return {
    translators: rows.map(mapPublicTranslator),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/**
 * The homepage catalog: listed translators in listing order (translators with
 * a full guide first, then the most used), paginated.
 */
export async function getListedCatalogPage(params: { page: number; pageSize: number }) {
  const page = Math.max(1, params.page || 1);
  const pageSize = Math.max(1, params.pageSize || 12);
  const listing = await getTranslatorListingSafe();
  const ids = listing.listedIds.slice((page - 1) * pageSize, page * pageSize);
  const rows = ids.length
    ? await prisma.translator.findMany({ where: { id: { in: ids }, isActive: true, archivedAt: null }, include: publicTranslatorInclude })
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const total = listing.listedIds.length;
  return {
    translators: ids.map((id) => byId.get(id)).filter((row): row is NonNullable<typeof row> => Boolean(row)).map((row) => mapPublicTranslator(row)),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/** Homepage "featured": listed translators with a full guide, most used first, padded with the most used listed ones. */
export async function getHomepageFeaturedTranslators(limit = 6): Promise<PublicTranslator[]> {
  const listing = await getTranslatorListingSafe();
  const withGuide = listing.listedIds.filter((id) => listing.uniquePageIds.has(id));
  const ids = [...withGuide, ...listing.listedIds.filter((id) => !listing.uniquePageIds.has(id))].slice(0, limit);
  if (!ids.length) return [];
  const rows = await prisma.translator.findMany({ where: { id: { in: ids }, isActive: true, archivedAt: null }, include: publicTranslatorInclude });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.map((id) => byId.get(id)).filter((row): row is NonNullable<typeof row> => Boolean(row)).map((row) => mapPublicTranslator(row));
}

/** Keeps only the slugs of listed translators, in the given order. */
export async function filterListedSlugs(slugs: string[]) {
  const listing = await getTranslatorListingSafe();
  const listedSlugs = new Set([...listing.details.values()].filter((detail) => detail.listed).map((detail) => detail.slug));
  return slugs.filter((slug) => listedSlugs.has(slug));
}

function normalizeTranslatorInput(rawInput: TranslatorUpsertInput) {
  const input = sanitizeGeneratedText(rawInput);
  assertNoEmDash(input, "Translator public copy");
  const modeRows = input.modes || [];
  const exampleRows = input.examples || [];

  const categoryIds = Array.from(new Set(input.categoryIds.filter(Boolean)));
  const primaryCategoryId =
    input.primaryCategoryId && categoryIds.includes(input.primaryCategoryId)
      ? input.primaryCategoryId
      : categoryIds[0] || null;
  const editorial = input.editorial || {};
  const editorialLists = (editorial.lists || []).map((item, index) => ({
    ...item,
    sortOrder: item.sortOrder || index + 1,
  }));
  const editorialExamples = (editorial.examples || []).map((item, index) => ({
    ...item,
    contextTitle: item.contextTitle || null,
    sortOrder: item.sortOrder || index + 1,
  }));
  const editorialFaq = (editorial.faq || []).map((item, index) => ({
    ...item,
    sortOrder: item.sortOrder || index + 1,
  }));

  return {
    ...input,
    iconName: input.iconName || null,
    seoTitle: input.seoTitle || null,
    seoDescription: input.seoDescription || null,
    modelOverride: input.modelOverride || null,
    primaryCategoryId,
    categoryIds,
    modeRows,
    exampleRows,
    editorial: {
      about: editorial.about || null,
      whatItDoes: editorial.whatItDoes || null,
      differenceDescription: editorial.differenceDescription || null,
      editorialLists,
      editorialExamples,
      editorialFaq,
    },
  };
}

function editorialCreateData(normalized: ReturnType<typeof normalizeTranslatorInput>) {
  return {
    editorialContent: {
      create: {
        about: normalized.editorial.about,
        whatItDoes: normalized.editorial.whatItDoes,
        differenceDescription: normalized.editorial.differenceDescription,
      },
    },
    editorialLists: { createMany: { data: normalized.editorial.editorialLists } },
    editorialExamples: { createMany: { data: normalized.editorial.editorialExamples } },
    editorialFaqs: { createMany: { data: normalized.editorial.editorialFaq } },
  };
}

export async function createTranslator(input: TranslatorUpsertInput) {
  const slug = await ensureUniqueTranslatorSlug(input.slug);
  const normalized = normalizeTranslatorInput(input);
  const settings = await getAppSettings();
  const allowManualFeatured = !settings.autoFeaturedEnabled;

  const created = await prisma.translator.create({
    data: {
      name: normalized.name,
      slug,
      title: normalized.title,
      subtitle: normalized.subtitle,
      shortDescription: normalized.shortDescription,
      sourceLabel: normalized.sourceLabel,
      targetLabel: normalized.targetLabel,
      iconName: normalized.iconName,
      promptSystem: normalized.promptSystem,
      promptInstructions: normalized.promptInstructions,
      seoTitle: normalized.seoTitle,
      seoDescription: normalized.seoDescription,
      modelOverride: normalized.modelOverride,
      isActive: normalized.isActive,
      isFeatured: allowManualFeatured ? normalized.isFeatured : false,
      featuredRank: null,
      featuredSource: FeaturedSource.MANUAL,
      shareImagePath: null,
      shareImageHash: null,
      shareImageUpdatedAt: null,
      showModeSelector: normalized.showModeSelector,
      showSwap: normalized.showSwap,
      showExamples: normalized.showExamples,
      sortOrder: normalized.sortOrder,
      primaryCategoryId: normalized.primaryCategoryId,
      modes: {
        createMany: {
          data: normalized.modeRows,
        },
      },
      examples: {
        createMany: {
          data: normalized.exampleRows,
        },
      },
      categories: {
        create: normalized.categoryIds.map((categoryId, index) => ({
          categoryId,
          sortOrder: index + 1,
        })),
      },
      ...editorialCreateData(normalized),
    },
    include: {
      modes: { orderBy: { sortOrder: "asc" } },
      examples: { orderBy: { sortOrder: "asc" } },
      categories: {
        include: {
          category: true,
        },
      },
    },
  });

  await ensureTranslatorShareImageById(created.id);

  if (settings.autoFeaturedEnabled) {
    await maybeRecalculateAutoFeaturedTranslators("settings-save");
  }

  invalidatePublicTranslatorCaches();
  return created;
}

export async function updateTranslator(id: string, input: TranslatorUpsertInput) {
  const slug = await ensureUniqueTranslatorSlug(input.slug, { excludeId: id });
  const normalized = normalizeTranslatorInput(input);
  const hasEditorial = input.editorial !== undefined;
  const settings = await getAppSettings();
  const allowManualFeatured = !settings.autoFeaturedEnabled;
  const existing = await prisma.translator.findUnique({
    where: { id },
    select: {
      id: true,
      isActive: true,
      name: true,
      subtitle: true,
      shortDescription: true,
      sourceLabel: true,
      targetLabel: true,
    },
  });
  const growthActivation = Boolean(existing && !existing.isActive && normalized.isActive && await isGrowthManagedTranslator(id));

  let updated = await prisma.$transaction(async (tx) => {
    await tx.translationMode.deleteMany({ where: { translatorId: id } });
    await tx.translatorExample.deleteMany({ where: { translatorId: id } });
    await tx.translatorCategory.deleteMany({ where: { translatorId: id } });
    if (hasEditorial) {
      await tx.translatorEditorialContent.deleteMany({ where: { translatorId: id } });
      await tx.translatorEditorialList.deleteMany({ where: { translatorId: id } });
      await tx.translatorEditorialExample.deleteMany({ where: { translatorId: id } });
      await tx.translatorEditorialFaq.deleteMany({ where: { translatorId: id } });
    }

    return tx.translator.update({
      where: { id },
      data: {
        name: normalized.name,
        slug,
        title: normalized.title,
        subtitle: normalized.subtitle,
        shortDescription: normalized.shortDescription,
        sourceLabel: normalized.sourceLabel,
        targetLabel: normalized.targetLabel,
        iconName: normalized.iconName,
        promptSystem: normalized.promptSystem,
        promptInstructions: normalized.promptInstructions,
        seoTitle: normalized.seoTitle,
        seoDescription: normalized.seoDescription,
        modelOverride: normalized.modelOverride,
        isActive: growthActivation ? false : normalized.isActive,
        isFeatured: allowManualFeatured ? normalized.isFeatured : false,
        featuredRank: allowManualFeatured ? null : undefined,
        featuredSource: FeaturedSource.MANUAL,
        showModeSelector: normalized.showModeSelector,
        showSwap: normalized.showSwap,
        showExamples: normalized.showExamples,
        sortOrder: normalized.sortOrder,
        archivedAt: normalized.isActive && !growthActivation ? null : undefined,
        primaryCategoryId: normalized.primaryCategoryId,
        modes: {
          createMany: {
            data: normalized.modeRows,
          },
        },
        examples: {
          createMany: {
            data: normalized.exampleRows,
          },
        },
        categories: {
          create: normalized.categoryIds.map((categoryId, index) => ({
            categoryId,
            sortOrder: index + 1,
          })),
        },
        ...(hasEditorial ? editorialCreateData(normalized) : {}),
      },
      include: {
        modes: { orderBy: { sortOrder: "asc" } },
        examples: { orderBy: { sortOrder: "asc" } },
        categories: {
          include: {
            category: true,
          },
        },
      },
    });
  });

  const shareFieldsChanged =
    !existing ||
    existing.name !== updated.name ||
    existing.subtitle !== updated.subtitle ||
    existing.shortDescription !== updated.shortDescription ||
    existing.sourceLabel !== updated.sourceLabel ||
    existing.targetLabel !== updated.targetLabel;

  if (shareFieldsChanged || !updated.shareImagePath) {
    await ensureTranslatorShareImageById(updated.id, { force: shareFieldsChanged, throwOnError: growthActivation });
  }

  if (growthActivation) {
    await assertGrowthTranslatorActivationReady(updated.id);
    updated = await prisma.translator.update({
      where: { id: updated.id },
      data: { isActive: true, archivedAt: null },
      include: {
        modes: { orderBy: { sortOrder: "asc" } },
        examples: { orderBy: { sortOrder: "asc" } },
        categories: { include: { category: true } },
      },
    });
  }

  if (settings.autoFeaturedEnabled) {
    await maybeRecalculateAutoFeaturedTranslators("settings-save");
  }

  invalidatePublicTranslatorCaches();
  return updated;
}

export async function duplicateTranslator(id: string) {
  const translator = await prisma.translator.findUnique({
    where: { id },
    include: {
      modes: { orderBy: { sortOrder: "asc" } },
      examples: { orderBy: { sortOrder: "asc" } },
      editorialContent: true,
      editorialLists: { orderBy: [{ kind: "asc" }, { sortOrder: "asc" }] },
      editorialExamples: { orderBy: { sortOrder: "asc" } },
      editorialFaqs: { orderBy: { sortOrder: "asc" } },
      categories: { orderBy: [{ sortOrder: "asc" }] },
    },
  });

  if (!translator) {
    return null;
  }

  const slug = await ensureUniqueTranslatorSlug(`${translator.slug}-copy`);

  const duplicated = await prisma.translator.create({
    data: {
      name: `${translator.name} Copy`,
      slug,
      title: translator.title,
      subtitle: translator.subtitle,
      shortDescription: translator.shortDescription,
      sourceLabel: translator.sourceLabel,
      targetLabel: translator.targetLabel,
      iconName: translator.iconName,
      promptSystem: translator.promptSystem,
      promptInstructions: translator.promptInstructions,
      modelOverride: translator.modelOverride,
      seoTitle: translator.seoTitle,
      seoDescription: translator.seoDescription,
      showModeSelector: translator.showModeSelector,
      showSwap: translator.showSwap,
      showExamples: translator.showExamples,
      isActive: false,
      isFeatured: false,
      featuredRank: null,
      featuredSource: FeaturedSource.MANUAL,
      shareImagePath: null,
      shareImageHash: null,
      shareImageUpdatedAt: null,
      sortOrder: translator.sortOrder + 1,
      primaryCategoryId: translator.primaryCategoryId,
      modes: {
        createMany: {
          data: translator.modes.map((mode) => ({
            key: mode.key,
            label: mode.label,
            description: mode.description,
            instruction: mode.instruction,
            sortOrder: mode.sortOrder,
          })),
        },
      },
      examples: {
        createMany: {
          data: translator.examples.map((example) => ({
            label: example.label,
            value: example.value,
            sortOrder: example.sortOrder,
          })),
        },
      },
      categories: {
        create: translator.categories.map((item) => ({
          categoryId: item.categoryId,
          sortOrder: item.sortOrder,
        })),
      },
      editorialContent: translator.editorialContent
        ? {
            create: {
              about: translator.editorialContent.about,
              whatItDoes: translator.editorialContent.whatItDoes,
              differenceDescription: translator.editorialContent.differenceDescription,
            },
          }
        : undefined,
      editorialLists: {
        createMany: {
          data: translator.editorialLists.map((item) => ({
            kind: item.kind,
            content: item.content,
            sortOrder: item.sortOrder,
          })),
        },
      },
      editorialExamples: {
        createMany: {
          data: translator.editorialExamples.map((item) => ({
            contextTitle: item.contextTitle,
            originalText: item.originalText,
            transformedText: item.transformedText,
            sortOrder: item.sortOrder,
          })),
        },
      },
      editorialFaqs: {
        createMany: {
          data: translator.editorialFaqs.map((item) => ({
            question: item.question,
            answer: item.answer,
            sortOrder: item.sortOrder,
          })),
        },
      },
    },
  });

  await ensureTranslatorShareImageById(duplicated.id);

  invalidatePublicTranslatorCaches();
  return duplicated;
}

export async function toggleTranslatorActive(id: string, active?: boolean) {
  const current = await prisma.translator.findUnique({ where: { id } });
  if (!current) {
    return null;
  }

  const next = active ?? !current.isActive;

  if (!current.isActive && next && await isGrowthManagedTranslator(id)) {
    await ensureTranslatorShareImageById(id, { throwOnError: true });
    await assertGrowthTranslatorActivationReady(id);
  }

  const updated = await prisma.translator.update({
    where: { id },
    data: {
      isActive: next,
      archivedAt: next ? null : current.archivedAt,
    },
  });

  await maybeRecalculateAutoFeaturedTranslators("settings-save");
  invalidatePublicTranslatorCaches();
  return updated;
}

export async function archiveTranslator(id: string) {
  const updated = await prisma.translator.update({
    where: { id },
    data: {
      archivedAt: new Date(),
      isActive: false,
      isFeatured: false,
      featuredRank: null,
    },
  });

  await maybeRecalculateAutoFeaturedTranslators("settings-save");
  invalidatePublicTranslatorCaches();
  return updated;
}

export async function unarchiveTranslator(id: string) {
  const updated = await prisma.translator.update({
    where: { id },
    data: {
      archivedAt: null,
      isActive: true,
    },
  });

  await maybeRecalculateAutoFeaturedTranslators("settings-save");
  invalidatePublicTranslatorCaches();
  return updated;
}

export async function hardDeleteTranslator(id: string) {
  const existing = await prisma.translator.findUnique({
    where: { id },
    select: { shareImagePath: true },
  });
  const deleted = await prisma.translator.delete({ where: { id } });

  await deleteStoredShareImage(existing?.shareImagePath || null);

  await maybeRecalculateAutoFeaturedTranslators("settings-save");
  invalidatePublicTranslatorCaches();
  return deleted;
}

export async function createTranslationLog(data: {
  translatorId: string;
  inputText: string;
  outputText?: string;
  modeUsed?: string;
  status: TranslationStatus;
  inputLength: number;
  outputLength: number;
  model?: string;
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
  estimatedCost?: number | null;
  errorCode?: string;
  latencyMs?: number;
  ipHash?: string;
  userAgent?: string;
}) {
  const outputText = data.outputText ? sanitizeGeneratedString(data.outputText) : null;
  assertNoEmDash(outputText, "Persisted generated translator output");
  return prisma.translationLog.create({
    data: {
      ...data,
      outputText,
      modeUsed: data.modeUsed || null,
      model: data.model || null,
      promptTokens: data.promptTokens ?? null,
      completionTokens: data.completionTokens ?? null,
      totalTokens: data.totalTokens ?? null,
      estimatedCost: data.estimatedCost ?? null,
      errorCode: data.errorCode || null,
      latencyMs: data.latencyMs ?? null,
      ipHash: data.ipHash || null,
      userAgent: data.userAgent || null,
    },
  });
}

export async function getRecentTranslationLogs(limit = 100) {
  return prisma.translationLog.findMany({
    take: limit,
    orderBy: { createdAt: "desc" },
    include: {
      translator: {
        select: {
          id: true,
          name: true,
          slug: true,
        },
      },
    },
  });
}

export async function getAdminOverviewStats(days = 30) {
  const from = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const [
    totalTranslators,
    activeTranslators,
    featuredTranslators,
    categoriesCount,
    adsCount,
    totalTranslations,
    sums,
    topTranslators,
    recent,
    groupedUsage,
  ] = await Promise.all([
    prisma.translator.count(),
    prisma.translator.count({ where: { isActive: true, archivedAt: null } }),
    prisma.translator.count({ where: { isFeatured: true, archivedAt: null } }),
    prisma.category.count({ where: { archivedAt: null } }),
    prisma.adPlacement.count({ where: { archivedAt: null } }),
    prisma.translationLog.count({ where: { createdAt: { gte: from } } }),
    prisma.translationLog.aggregate({
      where: { createdAt: { gte: from }, status: TranslationStatus.SUCCESS },
      _sum: {
        totalTokens: true,
        estimatedCost: true,
      },
    }),
    prisma.translationLog.groupBy({
      by: ["translatorId"],
      where: { createdAt: { gte: from } },
      _count: { _all: true },
      _sum: {
        totalTokens: true,
        estimatedCost: true,
      },
      orderBy: {
        _count: {
          translatorId: "desc",
        },
      },
      take: 8,
    }),
    prisma.translationLog.findMany({
      where: { createdAt: { gte: from } },
      take: 12,
      orderBy: { createdAt: "desc" },
      include: {
        translator: {
          select: {
            id: true,
            name: true,
            slug: true,
          },
        },
      },
    }),
    prisma.translationLog.groupBy({
      by: ["createdAt"],
      where: { createdAt: { gte: from } },
      _count: { _all: true },
      _sum: { totalTokens: true, estimatedCost: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const translatorIds = topTranslators.map((item) => item.translatorId);
  const translatorMap = new Map(
    (
      await prisma.translator.findMany({
        where: { id: { in: translatorIds } },
        select: { id: true, name: true, slug: true },
      })
    ).map((item) => [item.id, item]),
  );

  const dailyMap = new Map<string, UsageSeriesPoint>();
  for (let i = 0; i < days; i += 1) {
    const date = new Date(from);
    date.setDate(date.getDate() + i);
    const key = date.toISOString().slice(0, 10);
    dailyMap.set(key, {
      date: key,
      translations: 0,
      totalTokens: 0,
      estimatedCost: 0,
    });
  }

  for (const row of groupedUsage) {
    const key = row.createdAt.toISOString().slice(0, 10);
    const current = dailyMap.get(key);
    if (!current) continue;
    current.translations += row._count._all;
    current.totalTokens += row._sum.totalTokens || 0;
    current.estimatedCost += Number(row._sum.estimatedCost || 0);
  }

  return {
    kpis: {
      totalTranslators,
      activeTranslators,
      featuredTranslators,
      categoriesCount,
      adsCount,
      totalTranslations,
      totalTokens: sums._sum.totalTokens || 0,
      estimatedSpend: Number(sums._sum.estimatedCost || 0),
    },
    topTranslators: topTranslators.map((row) => ({
      translatorId: row.translatorId,
      name: translatorMap.get(row.translatorId)?.name || "Unknown translator",
      slug: translatorMap.get(row.translatorId)?.slug || "unknown",
      usageCount: row._count._all,
      totalTokens: row._sum.totalTokens || 0,
      estimatedSpend: Number(row._sum.estimatedCost || 0),
    })),
    series: Array.from(dailyMap.values()),
    recent: recent.map((item) => ({
      id: item.id,
      translator: item.translator,
      status: item.status,
      model: item.model,
      totalTokens: item.totalTokens || 0,
      estimatedCost: Number(item.estimatedCost || 0),
      createdAt: item.createdAt.toISOString(),
    })),
  };
}


export interface PublicTranslatorDirectoryGroup {
  category: { name: string; slug: string; description: string | null } | null;
  translators: Array<{ name: string; slug: string; shortDescription: string; isNew: boolean; hasGuide: boolean }>;
}

/**
 * Listed translators grouped by primary category for the /translators hubs.
 * Within a category, translators with a full guide come first, then the most
 * used. Unlisted translators are left out (see lib/seo/translator-listing.ts).
 */
export async function getPublicTranslatorDirectory(): Promise<PublicTranslatorDirectoryGroup[]> {
  const listing = await getTranslatorListingSafe();
  const order = new Map(listing.listedIds.map((id, index) => [id, index]));
  const rows = await prisma.translator.findMany({
    where: { isActive: true, archivedAt: null, slug: { not: "" }, id: { in: listing.listedIds } },
    select: {
      id: true,
      name: true,
      slug: true,
      shortDescription: true,
      createdAt: true,
      primaryCategory: { select: { name: true, slug: true, description: true, isActive: true, archivedAt: true, sortOrder: true } },
      categories: {
        select: { category: { select: { name: true, slug: true, description: true, isActive: true, archivedAt: true, sortOrder: true } } },
        orderBy: { sortOrder: "asc" },
      },
    },
  });
  rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  const newSince = Date.now() - 14 * 86_400_000;

  const groups = new Map<string, PublicTranslatorDirectoryGroup & { sortOrder: number }>();
  for (const row of rows) {
    const direct = row.primaryCategory && row.primaryCategory.isActive && !row.primaryCategory.archivedAt ? row.primaryCategory : null;
    const primary = direct || row.categories.map((link) => link.category).find((c) => c.isActive && !c.archivedAt) || null;
    const key = primary?.slug || "__none__";
    if (!groups.has(key)) {
      groups.set(key, {
        category: primary ? { name: primary.name, slug: primary.slug, description: primary.description?.trim() || null } : null,
        translators: [],
        sortOrder: primary?.sortOrder ?? 9999,
      });
    }
    groups.get(key)!.translators.push({
      name: row.name,
      slug: row.slug,
      shortDescription: row.shortDescription,
      isNew: row.createdAt.getTime() >= newSince,
      hasGuide: listing.uniquePageIds.has(row.id),
    });
  }

  return [...groups.values()]
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.category?.name || "~").localeCompare(b.category?.name || "~"))
    .map((group) => ({ category: group.category, translators: group.translators }));
}

export interface NextStyleOption {
  slug: string;
  name: string;
}

const NEXT_STYLE_CACHE_TTL_MS = 5 * 60_000;
let nextStylePool: { expiresAt: number; rows: NextStyleOption[] } | null = null;

function stableHash(value: string) {
  let hash = 0;
  for (const char of value) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash;
}

/**
 * Translators offered as "same text, new twist" after a result. Only listed
 * translators (see lib/seo/translator-listing.ts) are promoted, and the window rotates by the current slug so different pages
 * surface different styles instead of everyone seeing the same six.
 */
export async function getNextStyleOptions(currentSlug: string, limit = 6): Promise<NextStyleOption[]> {
  const now = Date.now();
  if (!nextStylePool || nextStylePool.expiresAt <= now) {
    const rows = await prisma.translator.findMany({
      where: { isActive: true, archivedAt: null, ...(await listedTranslatorWhere()) },
      select: { slug: true, name: true },
      orderBy: { slug: "asc" },
    });
    nextStylePool = { expiresAt: now + NEXT_STYLE_CACHE_TTL_MS, rows };
  }
  const pool = nextStylePool.rows.filter((row) => row.slug !== currentSlug);
  if (pool.length <= limit) return pool;
  const start = stableHash(currentSlug) % pool.length;
  return Array.from({ length: limit }, (_, index) => pool[(start + index) % pool.length]);
}
