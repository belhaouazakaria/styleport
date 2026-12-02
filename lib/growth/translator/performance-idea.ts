import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";

export interface TranslatorPerformanceRow {
  slug: string;
  name: string;
  impressions: number;
  saves: number;
  pinClicks: number;
  outboundClicks: number;
}

export interface PerformanceIdea {
  clusterName: string;
  intendedNeed: string;
  score: number;
  winners: Array<{ slug: string; name: string; engagement: number }>;
}

const WINDOW_DAYS = 28;
const MIN_IMPRESSIONS = 300;

function engagement(row: TranslatorPerformanceRow) {
  return row.outboundClicks * 5 + row.saves * 3 + row.pinClicks * 2 + row.impressions * 0.01;
}

/** Best translators first. Needs real traffic so a handful of views never wins. */
export function rankTopTranslators(rows: TranslatorPerformanceRow[], limit = 3) {
  return rows
    .filter((row) => row.impressions >= MIN_IMPRESSIONS && row.outboundClicks + row.saves + row.pinClicks > 0)
    .map((row) => ({ ...row, engagement: Math.round(engagement(row)) }))
    .sort((a, b) => b.engagement - a.engagement || a.slug.localeCompare(b.slug))
    .slice(0, limit);
}

function plainName(name: string) {
  return name.replace(/\s+translator$/i, "").replace(/\s+/g, " ").trim() || name;
}

/**
 * A brief for the existing translator generator: a NEW translator for the same
 * audience as the proven winners, with a clearly different persona. Dedupe,
 * quality checks and the AI budget are enforced by the generator as usual.
 */
export function buildPerformanceIdea(rows: TranslatorPerformanceRow[], avoid: string[] = []): PerformanceIdea | null {
  const winners = rankTopTranslators(rows);
  if (!winners.length) return null;
  const names = winners.map((item) => plainName(item.name)).join(", ");
  return {
    clusterName: `Fresh twist for fans of ${plainName(winners[0].name)}`.slice(0, 120),
    intendedNeed:
      `Our Pinterest audience engages most with: ${names}. Create ONE new, original SayTwist Translator for the same audience ` +
      "that shares what makes these work (a fun, instantly recognisable voice and a shareable result) but is a clearly " +
      "different persona or topic from every existing Translator. Do not copy competitor or source prompts." +
      (avoid.length ? ` Already rejected as duplicates, do not create anything like: ${avoid.slice(0, 3).join(", ")}.` : ""),
    score: 70,
    winners: winners.map((item) => ({ slug: item.slug, name: item.name, engagement: item.engagement })),
  };
}

/** Last 28 UTC days of Pinterest results per translator destination page. */
export async function loadTranslatorPerformance(day: string): Promise<TranslatorPerformanceRow[]> {
  const since = new Date(new Date(day + "T00:00:00.000Z").getTime() - WINDOW_DAYS * 86_400_000);
  const rows = await prisma.$queryRaw<Array<{
    slug: string; impressions: bigint | null; saves: bigint | null;
    pin_clicks: bigint | null; outbound: bigint | null;
  }>>(Prisma.sql`
    SELECT substring(p."destinationUrl" from '/translators/([a-z0-9-]+)') AS slug,
           sum(coalesce(m."impressions", 0)) AS impressions,
           sum(coalesce(m."saves", 0)) AS saves,
           sum(coalesce(m."pinClicks", 0)) AS pin_clicks,
           sum(coalesce(m."outboundClicks", 0)) AS outbound
    FROM "GrowthPinterestPin" p
    JOIN "GrowthPinterestPinMetricDaily" m ON m."pinId" = p."id"
    WHERE m."metricDate" >= ${since} AND p."destinationUrl" ~ '/translators/[a-z0-9-]+'
    GROUP BY 1`);
  const slugs = rows.map((row) => row.slug).filter(Boolean);
  if (!slugs.length) return [];
  const live = await prisma.translator.findMany({
    where: { slug: { in: slugs }, isActive: true, archivedAt: null },
    select: { slug: true, name: true },
  });
  const names = new Map(live.map((item) => [item.slug, item.name]));
  return rows.flatMap((row) => {
    const name = names.get(row.slug);
    if (!name) return [];
    return [{
      slug: row.slug, name,
      impressions: Number(row.impressions ?? 0), saves: Number(row.saves ?? 0),
      pinClicks: Number(row.pin_clicks ?? 0), outboundClicks: Number(row.outbound ?? 0),
    }];
  });
}
