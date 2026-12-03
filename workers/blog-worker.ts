import { runBlogCycle } from "@/lib/blog/runner";
import { loadBlogReportSection } from "@/lib/blog/report";
import { requeueFailedTopics } from "@/lib/blog/topics";

/**
 * Scheduled blog publisher. Safe to run daily: it only writes when the weekly
 * cadence says a post is due, and does nothing unless BLOG_AUTOPUBLISH_ENABLED=true.
 *
 *   tsx workers/blog-worker.ts            run the normal schedule
 *   tsx workers/blog-worker.ts --force    publish the next topic now
 *   tsx workers/blog-worker.ts --requeue-failed   retry topics that failed, then run normally
 */
async function notify(message: string) {
  const url = process.env.BLOG_DISCORD_WEBHOOK_URL?.trim();
  if (!url) return;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (parsed.protocol !== "https:" || !["discord.com", "discordapp.com"].includes(parsed.hostname) || !parsed.pathname.startsWith("/api/webhooks/")) return;
  await fetch(parsed, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: message.slice(0, 1800), allowed_mentions: { parse: [] } }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}

async function main() {
  if (process.argv.includes("--requeue-failed")) console.log("[blog-worker] requeued failed topics:", await requeueFailedTopics());
  const result = await runBlogCycle({ force: process.argv.includes("--force") });
  console.log("[blog-worker]", JSON.stringify(result));
  if (result.status === "PUBLISHED") {
    await notify(`📝 New SayTwist blog post is live. Request indexing in Search Console:\n**${result.title}**\n<${result.url}>`);
  } else if (result.status === "FAILED") {
    await notify(`⚠️ Blog generation failed for "${result.topic}": ${result.error}`);
    process.exitCode = 1;
  }
  const section = await loadBlogReportSection();
  console.log("[blog-worker] queued=%d needsIndexing=%d", section.queued, section.needsIndexing.length);
}

void main().catch((error) => {
  console.error("[blog-worker] Fatal error", error);
  process.exitCode = 1;
});
