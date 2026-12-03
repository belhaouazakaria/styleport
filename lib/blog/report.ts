import type { BlogReportSection } from "@/lib/blog/report-format";
import { blogPostUrl, readBlogSchedule } from "@/lib/blog/runner";
import { listBlogPosts, listBlogTopics } from "@/lib/blog/store";

export async function loadBlogReportSection(now = new Date()): Promise<BlogReportSection> {
  const [posts, topics] = await Promise.all([listBlogPosts(), listBlogTopics()]);
  const schedule = readBlogSchedule();
  const published = posts.filter((post) => post.status === "PUBLISHED" && post.publishedAt);
  const age = (post: { publishedAt: string | null }) => now.getTime() - new Date(post.publishedAt as string).getTime();
  const toItem = (post: { title: string; slug: string }) => ({ title: post.title, url: blogPostUrl(post.slug) });
  return {
    enabled: schedule.enabled,
    perWeek: schedule.perWeek,
    queued: topics.filter((topic) => topic.status === "PLANNED").length,
    recent: published.filter((post) => age(post) < 2 * 86_400_000).map(toItem),
    needsIndexing: published.filter((post) => !post.indexingRequestedAt && age(post) < 21 * 86_400_000).map(toItem),
    publishedLast7Days: published.filter((post) => age(post) < 7 * 86_400_000).length,
  };
}
