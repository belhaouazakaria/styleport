import { prisma } from "@/lib/prisma";
import { listedTranslatorWhere } from "@/lib/seo/translator-listing";
import { getAppBaseUrl } from "@/lib/env";
import { generateBlogDraft, toBlogPost, type BlogTextProvider, type BlogTranslatorRef } from "@/lib/blog/generate";
import { appendBlogEvent, listBlogPosts, saveBlogPost } from "@/lib/blog/store";
import { addManualTopic, ensureSeedTopics, pickNextTopic, updateTopic } from "@/lib/blog/topics";
import type { BlogIntent, BlogPost, BlogTopic } from "@/lib/blog/types";

const DAY = 86_400_000;
const MIN_HOURS_BETWEEN_AUTO_POSTS = 40;

export interface BlogSchedule {
  perWeek: number;
  enabled: boolean;
}

export function readBlogSchedule(env: NodeJS.ProcessEnv = process.env): BlogSchedule {
  const requested = Number.parseInt(env.BLOG_POSTS_PER_WEEK || "3", 10);
  return {
    enabled: env.BLOG_AUTOPUBLISH_ENABLED === "true",
    perWeek: Number.isFinite(requested) ? Math.min(4, Math.max(1, requested)) : 3,
  };
}

/** Pure scheduling rule: 2 to 4 posts a week, evenly spaced, never two in a day. */
export function isAutoPostDue(posts: Pick<BlogPost, "publishedAt" | "source" | "status">[], schedule: BlogSchedule, now: Date) {
  if (!schedule.enabled) return false;
  const published = posts
    .filter((post) => post.status === "PUBLISHED" && post.publishedAt)
    .map((post) => new Date(post.publishedAt as string).getTime())
    .sort((a, b) => b - a);
  const inLastWeek = published.filter((time) => now.getTime() - time < 7 * DAY).length;
  if (inLastWeek >= schedule.perWeek) return false;
  const last = published[0];
  return last === undefined || now.getTime() - last >= MIN_HOURS_BETWEEN_AUTO_POSTS * 3_600_000;
}

export async function loadActiveTranslatorRefs(): Promise<BlogTranslatorRef[]> {
  const rows = await prisma.translator.findMany({
    // Only listed translators: the blog should not point readers at unlisted pages.
    where: { isActive: true, archivedAt: null, slug: { not: "" }, ...(await listedTranslatorWhere()) },
    select: { slug: true, name: true, shortDescription: true },
    orderBy: [{ sortOrder: "asc" }, { updatedAt: "desc" }],
  });
  return rows.map((row) => ({ slug: row.slug, name: row.name, description: row.shortDescription }));
}

function relatedFor(primary: BlogTranslatorRef | null, all: BlogTranslatorRef[]) {
  // Prefer the translators the blog already links to least, so internal links spread out.
  return all.filter((item) => item.slug !== primary?.slug).slice(0, 24);
}

export function blogPostUrl(slug: string) {
  return new URL(`/blog/${slug}`, getAppBaseUrl()).toString();
}

async function generateForTopic(topic: Pick<BlogTopic, "keyword" | "intent" | "notes" | "translatorSlug">, options: {
  source: "AUTO" | "MANUAL";
  status: "PUBLISHED" | "DRAFT";
  provider?: BlogTextProvider;
}) {
  const [translators, existing] = await Promise.all([loadActiveTranslatorRefs(), listBlogPosts()]);
  const primary = translators.find((item) => item.slug === topic.translatorSlug) || null;
  const draft = await generateBlogDraft(
    {
      keyword: topic.keyword,
      intent: topic.intent,
      notes: topic.notes,
      primaryTranslator: primary,
      relatedTranslators: relatedFor(primary, translators),
      existingPosts: existing.map((post) => ({ slug: post.slug, title: post.title })),
    },
    {
      activeTranslatorSlugs: new Set(translators.map((item) => item.slug)),
      existing: existing.map((post) => ({ slug: post.slug, title: post.title })),
    },
    options.provider,
  );
  const post = toBlogPost(draft, { source: options.source, status: options.status, translatorSlug: topic.translatorSlug });
  await saveBlogPost(post);
  if (post.status === "PUBLISHED") {
    await appendBlogEvent({ type: "PUBLISHED", slug: post.slug, title: post.title, source: options.source, at: post.createdAt, announced: false });
  }
  return post;
}

export type BlogCycleResult =
  | { status: "DISABLED" | "NOT_DUE" | "NO_TOPIC" }
  | { status: "PUBLISHED"; slug: string; title: string; url: string }
  | { status: "FAILED"; topic: string; error: string };

/** One scheduled run: publish at most one auto post if the weekly cadence says it is due. */
export async function runBlogCycle(options: { now?: Date; force?: boolean; provider?: BlogTextProvider; schedule?: BlogSchedule } = {}): Promise<BlogCycleResult> {
  const now = options.now || new Date();
  const schedule = options.schedule || readBlogSchedule();
  if (!schedule.enabled && !options.force) return { status: "DISABLED" };

  const translators = await loadActiveTranslatorRefs();
  await ensureSeedTopics(new Set(translators.map((item) => item.slug)));

  if (!options.force && !isAutoPostDue(await listBlogPosts(), schedule, now)) return { status: "NOT_DUE" };

  const topic = await pickNextTopic(now);
  if (!topic) return { status: "NO_TOPIC" };

  try {
    const post = await generateForTopic(topic, { source: topic.source === "MANUAL" ? "MANUAL" : "AUTO", status: "PUBLISHED", provider: options.provider });
    await updateTopic(topic.id, { status: "PUBLISHED", postSlug: post.slug, lastError: null, attempts: topic.attempts + 1 });
    return { status: "PUBLISHED", slug: post.slug, title: post.title, url: blogPostUrl(post.slug) };
  } catch (error) {
    const message = (error instanceof Error ? error.message : "Generation failed.").slice(0, 400);
    const attempts = topic.attempts + 1;
    await updateTopic(topic.id, {
      attempts,
      lastError: message,
      status: attempts >= 3 ? "FAILED" : "PLANNED",
    });
    return { status: "FAILED", topic: topic.keyword, error: message };
  }
}

/** Owner-driven post from a title or idea. Generates immediately, optionally as a draft. */
export async function createManualBlogPost(input: {
  keyword: string;
  notes: string | null;
  translatorSlug: string | null;
  intent?: BlogIntent;
  publish: boolean;
  provider?: BlogTextProvider;
}) {
  const topic = await addManualTopic({ keyword: input.keyword, translatorSlug: input.translatorSlug, notes: input.notes, intent: input.intent });
  // addManualTopic starts the topic IN_PROGRESS so the scheduled run cannot pick it up too.
  try {
    const post = await generateForTopic(topic, { source: "MANUAL", status: input.publish ? "PUBLISHED" : "DRAFT", provider: input.provider });
    await updateTopic(topic.id, { status: "PUBLISHED", postSlug: post.slug, attempts: 1, lastError: null });
    return post;
  } catch (error) {
    await updateTopic(topic.id, { status: "FAILED", attempts: 1, lastError: (error instanceof Error ? error.message : "Generation failed.").slice(0, 400) });
    throw error;
  }
}
