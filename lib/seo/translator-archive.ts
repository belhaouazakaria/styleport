import { prisma } from "@/lib/prisma";
import { volumeSortValue } from "@/lib/seo/keyword-planner";
import { getSearchIndexingMap, searchIndexingFor } from "@/lib/seo/search-indexing";
import { getTranslatorListing, invalidateListingCache } from "@/lib/seo/translator-listing";

/**
 * Archiving unused translators with a permanent redirect to the closest kept
 * translator. Redirects live in AppSetting rows keyed by the archived slug so
 * no migration is needed; the translator page resolves them before a 404.
 * Unarchiving a translator makes its own page win again automatically.
 */
export const TRANSLATOR_REDIRECT_PREFIX = "seo.translatorRedirect.";
export const ARCHIVE_MIN_AGE_DAYS = 30;
export const ARCHIVE_USE_WINDOW_DAYS = 30;
const DAY_MS = 86_400_000;
const MAX_HOPS = 3;

export interface TranslatorRedirectRecord {
  to: string;
  at: string;
  reason: string;
}

export function translatorRedirectKey(slug: string) {
  return `${TRANSLATOR_REDIRECT_PREFIX}${slug}`;
}

function parseRedirect(value: unknown): TranslatorRedirectRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  return typeof raw.to === "string"
    ? { to: raw.to, at: typeof raw.at === "string" ? raw.at : "", reason: typeof raw.reason === "string" ? raw.reason : "" }
    : null;
}

/**
 * Where an archived translator's URL should go: the target translator's path,
 * following chained redirects, or the translator directory when the chain
 * ends somewhere that no longer exists. Null when the slug was never
 * redirected (a genuine 404).
 */
export async function resolveTranslatorRedirect(slug: string): Promise<string | null> {
  let current = slug;
  let redirected = false;
  for (let hop = 0; hop < MAX_HOPS; hop += 1) {
    const row = await prisma.appSetting.findUnique({ where: { key: translatorRedirectKey(current) } }).catch(() => null);
    const record = row ? parseRedirect(row.value) : null;
    if (!record) break;
    redirected = true;
    // An empty target means "no close match": send visitors to the directory.
    if (!record.to) return "/translators";
    current = record.to;
    const target = await prisma.translator
      .findUnique({ where: { slug: current }, select: { isActive: true, archivedAt: true } })
      .catch(() => null);
    if (target?.isActive && !target.archivedAt) return `/translators/${current}`;
  }
  return redirected ? "/translators" : null;
}

// Words too generic to say two translators are about the same thing.
const STOP_WORDS = new Set([
  "translator", "the", "a", "an", "and", "of", "to", "in", "speak", "speaking", "speech", "style", "language", "languages",
  "text", "talk", "generator", "english", "slang", "mode", "words", "voice", "plus", "year", "old", "new", "real",
]);
/** Minimum keyword volume (Keyword Planner upper bound) that protects a translator from archiving. */
export const ARCHIVE_PROTECT_MIN_VOLUME = 1000;

function tokens(value: string) {
  return new Set(value.toLowerCase().split(/[^a-z0-9]+/).filter((token) => token && !STOP_WORDS.has(token)));
}

function similarity(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return shared / (a.size + b.size - shared);
}

export interface ArchiveCandidate {
  id: string;
  slug: string;
  name: string;
  categorySlugs: string[];
}

export interface KeptTranslator {
  slug: string;
  name: string;
  categorySlugs: string[];
  recentUses: number;
}

/**
 * Picks the kept translator whose name is about the same thing (shares a
 * distinctive word), preferring the same category and then the most used.
 * Returns null when no kept translator shares a distinctive word: those
 * redirect to the directory rather than to an unrelated translator, which
 * search engines would treat like a dead page anyway.
 */
export function pickRedirectTarget(candidate: ArchiveCandidate, kept: KeptTranslator[]): string | null {
  const own = tokens(`${candidate.name} ${candidate.slug}`);
  let best: { slug: string; score: number } | null = null;
  for (const item of kept) {
    if (item.slug === candidate.slug) continue;
    const sameCategory = item.categorySlugs.some((slug) => candidate.categorySlugs.includes(slug));
    const nameScore = similarity(own, tokens(`${item.name} ${item.slug}`));
    if (nameScore === 0) continue;
    // Name overlap dominates; category match and popularity break ties.
    const score = nameScore * 10 + (sameCategory ? 1 : 0) + Math.min(item.recentUses, 1000) / 100_000;
    if (!best || score > best.score) best = { slug: item.slug, score };
  }
  return best?.slug ?? null;
}

export interface ArchivePlanItem {
  id: string;
  slug: string;
  name: string;
  redirectTo: string | null;
}

/**
 * Translators to archive: old enough, unused, no unique page, not chosen for
 * search, no meaningful search volume, not linked from the blog.
 */
export async function planUnusedTranslatorArchive(options: { now?: Date; blogSlugs?: string[] } = {}): Promise<ArchivePlanItem[]> {
  const now = options.now ?? new Date();
  const createdBefore = new Date(now.getTime() - ARCHIVE_MIN_AGE_DAYS * DAY_MS);
  const usedSince = new Date(now.getTime() - ARCHIVE_USE_WINDOW_DAYS * DAY_MS);
  const protectedSlugs = new Set(options.blogSlugs ?? []);

  const [translators, used, decisions, listing] = await Promise.all([
    prisma.translator.findMany({
      where: { isActive: true, archivedAt: null, slug: { not: "" } },
      select: {
        id: true,
        slug: true,
        name: true,
        createdAt: true,
        primaryCategory: { select: { slug: true } },
        categories: { select: { category: { select: { slug: true } } } },
      },
    }),
    prisma.translationLog.groupBy({ by: ["translatorId"], where: { createdAt: { gte: usedSince } }, _count: { _all: true } }),
    getSearchIndexingMap(undefined, { fresh: true }),
    getTranslatorListing({ fresh: true }),
  ]);
  const usedIds = new Set(used.filter((row) => row._count._all > 0).map((row) => row.translatorId));
  const categoriesOf = (row: (typeof translators)[number]) =>
    [...new Set([row.primaryCategory?.slug, ...row.categories.map((link) => link.category.slug)].filter((slug): slug is string => Boolean(slug)))];

  const kept: KeptTranslator[] = translators
    .filter((row) => listing.listedSet.has(row.id))
    .map((row) => ({ slug: row.slug, name: row.name, categorySlugs: categoriesOf(row), recentUses: listing.recentUses.get(row.id) ?? 0 }));

  return translators
    .filter((row) =>
      row.createdAt < createdBefore &&
      !usedIds.has(row.id) &&
      !listing.uniquePageIds.has(row.id) &&
      !listing.listedSet.has(row.id) &&
      searchIndexingFor(decisions, row.id).status === "NOINDEX" &&
      // Translators with real search demand stay (unlinked) for a future guide.
      volumeSortValue(searchIndexingFor(decisions, row.id).keywordVolume) < ARCHIVE_PROTECT_MIN_VOLUME &&
      !protectedSlugs.has(row.slug),
    )
    .map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      redirectTo: pickRedirectTarget({ id: row.id, slug: row.slug, name: row.name, categorySlugs: categoriesOf(row) }, kept),
    }))
    .sort((a, b) => a.slug.localeCompare(b.slug));
}

/** Archives each planned translator and stores its redirect. */
export async function applyTranslatorArchive(plan: ArchivePlanItem[], now = new Date()) {
  const at = now.toISOString();
  for (const item of plan) {
    const record: TranslatorRedirectRecord = { to: item.redirectTo ?? "", at, reason: "UNUSED_ARCHIVED" };
    await prisma.$transaction([
      prisma.translator.update({
        where: { id: item.id },
        data: { archivedAt: now, isActive: false, isFeatured: false, featuredRank: null },
      }),
      prisma.appSetting.upsert({
        where: { key: translatorRedirectKey(item.slug) },
        create: { key: translatorRedirectKey(item.slug), value: { ...record } },
        update: { value: { ...record } },
      }),
    ]);
  }
  invalidateListingCache();
}
