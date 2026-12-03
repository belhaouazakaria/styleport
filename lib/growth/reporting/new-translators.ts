import { prisma } from "@/lib/prisma";
import { getAppBaseUrl } from "@/lib/env";

export interface NewTranslatorItem {
  name: string;
  url: string;
  live: boolean;
}

/** Translators created in the last 48 hours, whether Growth or an admin made them. */
export async function loadNewTranslators(now = new Date()): Promise<NewTranslatorItem[]> {
  const rows = await prisma.translator.findMany({
    where: { createdAt: { gte: new Date(now.getTime() - 48 * 3_600_000) }, archivedAt: null },
    select: { name: true, slug: true, isActive: true },
    orderBy: { createdAt: "desc" },
    take: 5,
  });
  const base = getAppBaseUrl();
  return rows.map((row) => ({
    name: row.name,
    live: row.isActive,
    url: new URL(row.isActive ? `/translators/${row.slug}` : "/admin/translators", base).toString(),
  }));
}

/** Discord field text for newly created translators. */
export function formatNewTranslatorsField(items: NewTranslatorItem[]): string {
  if (!items.length) return "";
  return items
    .map((item) => `• **${item.name}** ${item.live ? "is live" : "is a draft, review it in admin"}\n<${item.url}>`)
    .join("\n")
    .slice(0, 1000);
}
