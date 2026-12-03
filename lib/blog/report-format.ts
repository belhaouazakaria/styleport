export interface BlogReportSection {
  enabled: boolean;
  perWeek: number;
  queued: number;
  /** Published in the last 48 hours. */
  recent: Array<{ title: string; url: string }>;
  /** Published within 21 days and not yet marked as indexing-requested. */
  needsIndexing: Array<{ title: string; url: string }>;
  publishedLast7Days: number;
}

/** Discord field text. Links are bare so Discord does not unfurl a wall of previews. */
export function formatBlogReportField(section: BlogReportSection): string {
  const lines: string[] = [];
  if (!section.enabled && !section.recent.length && !section.needsIndexing.length) return "";
  lines.push(
    `${section.enabled ? "Auto-publishing on" : "Auto-publishing off"} · ${section.publishedLast7Days}/${section.perWeek} this week · ${section.queued} queued`,
  );
  if (section.recent.length) {
    lines.push("**New post live, request indexing:**");
    for (const item of section.recent.slice(0, 3)) lines.push(`• ${item.title}\n<${item.url}>`);
  }
  const waiting = section.needsIndexing.filter((item) => !section.recent.some((recent) => recent.url === item.url));
  if (waiting.length) lines.push(`Still waiting on an indexing request: ${waiting.length}`);
  return lines.join("\n").slice(0, 1000);
}
