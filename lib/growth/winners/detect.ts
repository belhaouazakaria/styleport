import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { normalizeTranslatorConcept } from "@/lib/growth/viral/niche";

export const WINNER_DEFAULT_IMPRESSIONS = 500;
export const WINNER_WINDOW_DAYS = 28;
export const WINNER_SETTING_KEY = "growth.winnerImpressionThreshold";
export const TRANSLATOR_PIN_HOST = "translator.whattypeof.com";

export type WinnerCandidate = {
  pinterestPinId: string;
  pinRowId: string;
  accountId: string;
  accountName: string | null;
  title: string | null;
  destinationUrl: string;
  conceptId: string | null;
  conceptTitle: string | null;
  conceptSourceUrl: string | null;
  pinTestId: string | null;
  impressions: number;
  saves: number;
  outboundClicks: number;
};

/** Configurable winner threshold: AppSetting override, then env, then 500. */
export async function readWinnerThreshold(
  env: Record<string, string | undefined> = process.env,
  reader: Pick<typeof prisma, "appSetting"> = prisma,
) {
  const valid = (v: unknown) => {
    const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
    return Number.isInteger(n) && n >= 50 && n <= 1_000_000 ? n : null;
  };
  try {
    const row = await reader.appSetting.findUnique({ where: { key: WINNER_SETTING_KEY } });
    const fromDb = valid(row?.value);
    if (fromDb) return fromDb;
  } catch { /* fall through to env/default */ }
  return valid(env.GROWTH_WINNER_IMPRESSION_THRESHOLD) ?? WINNER_DEFAULT_IMPRESSIONS;
}

export function isAnythingTranslateUrl(url: string | null | undefined) {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "anythingtranslate.com" || host.endsWith(".anythingtranslate.com");
  } catch { return false; }
}

/** True when a Pin already points at one of OUR translator pages. */
export function isOwnTranslatorUrl(url: string | null | undefined) {
  if (!url) return false;
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    return ["saytwist.com", "www.saytwist.com", TRANSLATOR_PIN_HOST].includes(host) &&
      /^\/translators\/[a-z0-9-]+\/?$/.test(u.pathname);
  } catch { return false; }
}

export function translatorPinUrl(slug: string) {
  if (!/^[a-z0-9-]{3,120}$/.test(slug)) throw Error("WINNER_TRANSLATOR_SLUG_INVALID");
  return `https://${TRANSLATOR_PIN_HOST}/translators/${slug}`;
}

export function conceptKeyFor(title: string | null | undefined, url: string) {
  const key = normalizeTranslatorConcept(title || "").slice(0, 160);
  if (key.length >= 3) return key;
  const slug = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() || "");
  return normalizeTranslatorConcept(slug.replace(/-/g, " ")).slice(0, 160) || slug.slice(0, 160);
}

/** All active Pins on all accounts that still point at anythingtranslate and have
 * at least `threshold` READY impressions in the last `windowDays` completed days.
 * Reads the daily Pin metric table (always populated by the hourly analytics
 * recovery) rather than the per-Pin summary columns, which go stale. */
export async function findWinnerCandidates(
  threshold: number,
  now = new Date(),
  windowDays = WINNER_WINDOW_DAYS,
  db: Pick<typeof prisma, "$queryRaw"> = prisma,
): Promise<WinnerCandidate[]> {
  const since = new Date(now.getTime() - windowDays * 86_400_000);
  const rows = await db.$queryRaw<Array<{
    pinterestPinId: string; pinRowId: string; accountId: string; accountName: string | null;
    title: string | null; destinationUrl: string; conceptId: string | null;
    conceptTitle: string | null; conceptSourceUrl: string | null; pinTestId: string | null;
    impressions: bigint; saves: bigint; outboundClicks: bigint;
  }>>(Prisma.sql`
    SELECT p."pinterestPinId", p."id" AS "pinRowId", p."accountId", a."username" AS "accountName",
      p."title", p."destinationUrl", c."id" AS "conceptId", c."title" AS "conceptTitle",
      c."sourceUrl" AS "conceptSourceUrl", t."id" AS "pinTestId",
      COALESCE(SUM(m."impressions"), 0)::bigint AS "impressions",
      COALESCE(SUM(m."saves"), 0)::bigint AS "saves",
      COALESCE(SUM(m."outboundClicks"), 0)::bigint AS "outboundClicks"
    FROM "GrowthPinterestPin" p
    JOIN "GrowthPinterestAccount" a ON a."id" = p."accountId"
    LEFT JOIN "GrowthViralPinTest" t ON t."pinterestPinId" = p."pinterestPinId"
    LEFT JOIN "GrowthViralConcept" c ON c."id" = t."conceptId"
    JOIN "GrowthPinterestPinMetricDaily" m ON m."pinId" = p."id"
      AND m."dataStatus" = 'READY' AND m."metricDate" >= ${since}
    WHERE p."isActive" = true AND a."connectionStatus"::text = 'CONNECTED'
      AND p."destinationUrl" ~* '^https?://([a-z0-9-]+\\.)*anythingtranslate\\.com(/|$)'
    GROUP BY p."id", p."pinterestPinId", p."accountId", a."username", p."title",
      p."destinationUrl", c."id", c."title", c."sourceUrl", t."id"
    HAVING COALESCE(SUM(m."impressions"), 0) >= ${threshold}
    ORDER BY 11 DESC`);
  return rows.map(r => ({
    ...r,
    impressions: Number(r.impressions), saves: Number(r.saves),
    outboundClicks: Number(r.outboundClicks),
  }));
}
