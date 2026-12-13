import { TranslationStatus } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { isPolicyNoindex } from "@/lib/seo/index-policy";
import { getSearchIndexingMap, searchIndexingFor, type SearchIndexingStatus } from "@/lib/seo/search-indexing";
import { parseTranslatorPage } from "@/lib/translator-page";

/**
 * Which translators the site links to (homepage, /translators, search,
 * related links). Unlisted translators stay published: anyone with the link
 * can open and use them, but navigation never points to them. This keeps the
 * site's visible catalog to pages with real content or real use.
 *
 * A translator is listed when it is active, not policy-locked, and any of:
 * - it has a published unique page,
 * - it was chosen for search indexing (INDEXED or CONTENT_PENDING),
 * - it had at least LISTING_MIN_USES successful translations in the last
 *   LISTING_WINDOW_DAYS days,
 * - an admin pinned it as listed.
 * An admin can also force a translator unlisted.
 */
export const LISTING_MIN_USES = 10;
export const LISTING_WINDOW_DAYS = 30;
export const LISTING_OVERRIDE_PREFIX = "seo.translatorListing.";
export const LISTING_OVERRIDES = ["LISTED", "UNLISTED"] as const;
export type ListingOverride = (typeof LISTING_OVERRIDES)[number];

const CACHE_TTL_MS = 5 * 60_000;
const DAY_MS = 86_400_000;

export interface ListingInput {
  slug: string;
  hasUniquePage: boolean;
  searchStatus: SearchIndexingStatus;
  recentUses: number;
  override: ListingOverride | null;
}

export type ListingReason = "OVERRIDE_LISTED" | "OVERRIDE_UNLISTED" | "POLICY_LOCKED" | "UNIQUE_PAGE" | "SEARCH_SELECTED" | "RECENT_USE" | "LOW_USE";

/** Pure listing rule, exported for tests and the admin page. */
export function decideListing(input: ListingInput): { listed: boolean; reason: ListingReason } {
  if (input.override === "UNLISTED") return { listed: false, reason: "OVERRIDE_UNLISTED" };
  if (isPolicyNoindex(input.slug)) return { listed: false, reason: "POLICY_LOCKED" };
  if (input.override === "LISTED") return { listed: true, reason: "OVERRIDE_LISTED" };
  if (input.hasUniquePage) return { listed: true, reason: "UNIQUE_PAGE" };
  if (input.searchStatus !== "NOINDEX") return { listed: true, reason: "SEARCH_SELECTED" };
  if (input.recentUses >= LISTING_MIN_USES) return { listed: true, reason: "RECENT_USE" };
  return { listed: false, reason: "LOW_USE" };
}

export function listingOverrideKey(translatorId: string) {
  return `${LISTING_OVERRIDE_PREFIX}${translatorId}`;
}

function parseOverride(value: unknown): ListingOverride | null {
  return typeof value === "string" && (LISTING_OVERRIDES as readonly string[]).includes(value) ? (value as ListingOverride) : null;
}

export interface ListingSnapshot {
  /** Listed translator ids, ordered by recent use (most used first). */
  listedIds: string[];
  listedSet: Set<string>;
  recentUses: Map<string, number>;
  uniquePageIds: Set<string>;
  details: Map<string, ListingInput & { listed: boolean; reason: ListingReason }>;
}

async function computeListing(now = new Date()): Promise<ListingSnapshot> {
  const since = new Date(now.getTime() - LISTING_WINDOW_DAYS * DAY_MS);
  const [translators, uses, overrides, decisions] = await Promise.all([
    prisma.translator.findMany({
      where: { isActive: true, archivedAt: null, slug: { not: "" } },
      select: {
        id: true,
        slug: true,
        editorialDrafts: {
          where: { status: "PUBLISHED" },
          orderBy: { publishedAt: "desc" },
          take: 1,
          select: { payload: true },
        },
      },
    }),
    prisma.translationLog.groupBy({
      by: ["translatorId"],
      where: { status: TranslationStatus.SUCCESS, createdAt: { gte: since } },
      _count: { _all: true },
    }),
    prisma.appSetting.findMany({ where: { key: { startsWith: LISTING_OVERRIDE_PREFIX } }, select: { key: true, value: true } }),
    getSearchIndexingMap(),
  ]);

  const recentUses = new Map(uses.map((row) => [row.translatorId, row._count._all]));
  const overrideById = new Map(overrides.map((row) => [row.key.slice(LISTING_OVERRIDE_PREFIX.length), parseOverride(row.value)]));
  const details: ListingSnapshot["details"] = new Map();
  const uniquePageIds = new Set<string>();

  for (const translator of translators) {
    const payload = translator.editorialDrafts[0]?.payload as { page?: unknown } | null | undefined;
    const hasUniquePage = parseTranslatorPage(payload?.page) !== null;
    if (hasUniquePage) uniquePageIds.add(translator.id);
    const input: ListingInput = {
      slug: translator.slug,
      hasUniquePage,
      searchStatus: searchIndexingFor(decisions, translator.id).status,
      recentUses: recentUses.get(translator.id) ?? 0,
      override: overrideById.get(translator.id) ?? null,
    };
    details.set(translator.id, { ...input, ...decideListing(input) });
  }

  const listedIds = [...details.entries()]
    .filter(([, detail]) => detail.listed)
    .sort(([, a], [, b]) => Number(b.hasUniquePage) - Number(a.hasUniquePage) || b.recentUses - a.recentUses || a.slug.localeCompare(b.slug))
    .map(([id]) => id);

  return { listedIds, listedSet: new Set(listedIds), recentUses, uniquePageIds, details };
}

let cache: { value: ListingSnapshot; expiresAt: number } | null = null;
let inFlight: Promise<ListingSnapshot> | null = null;

export function invalidateListingCache() {
  cache = null;
}

/**
 * Cached snapshot of the listing rule. If the database read fails, the last
 * good snapshot is reused; with none, the error propagates and callers fall
 * back to their own empty states.
 */
export async function getTranslatorListing(options: { fresh?: boolean } = {}): Promise<ListingSnapshot> {
  const now = Date.now();
  if (!options.fresh && cache && cache.expiresAt > now) return cache.value;
  if (!options.fresh && inFlight) return inFlight;
  const task = computeListing()
    .then((value) => {
      cache = { value, expiresAt: Date.now() + CACHE_TTL_MS };
      return value;
    })
    .catch((error) => {
      if (cache) {
        console.error("[translator-listing] refresh failed, reusing last snapshot", error);
        return cache.value;
      }
      throw error;
    })
    .finally(() => {
      if (inFlight === task) inFlight = null;
    });
  inFlight = task;
  return task;
}

const EMPTY_SNAPSHOT: ListingSnapshot = { listedIds: [], listedSet: new Set(), recentUses: new Map(), uniquePageIds: new Set(), details: new Map() };

/** For public pages: never throws. With no snapshot available, nothing is linked (pages still render). */
export async function getTranslatorListingSafe(): Promise<ListingSnapshot> {
  try {
    return await getTranslatorListing();
  } catch (error) {
    console.error("[translator-listing] unavailable, linking nothing", error);
    return EMPTY_SNAPSHOT;
  }
}

/** Prisma filter limiting a translator query to listed translators. */
export async function listedTranslatorWhere() {
  const listing = await getTranslatorListingSafe();
  return { id: { in: listing.listedIds } };
}

export async function setListingOverride(translatorId: string, override: ListingOverride | null) {
  const key = listingOverrideKey(translatorId);
  if (override === null) {
    await prisma.appSetting.deleteMany({ where: { key } });
  } else {
    await prisma.appSetting.upsert({ where: { key }, create: { key, value: override }, update: { value: override } });
  }
  invalidateListingCache();
}
