import { randomUUID } from "node:crypto";

import { BLOG_SEED_KEYWORDS } from "@/lib/blog/seed-keywords";
import { listBlogPosts, listBlogTopics, mutateBlogTopics } from "@/lib/blog/store";
import type { BlogIntent, BlogTopic } from "@/lib/blog/types";

const INTENT_ROTATION: BlogIntent[] = ["examples", "how-to", "phrases", "explainer", "use-cases", "history", "comparison"];

/** Same translator is not written about twice within this many days. */
const TRANSLATOR_COOLDOWN_DAYS = 14;
const MAX_ATTEMPTS = 3;

export function seedTopicPriority(tier: 1 | 2 | 3, rank: number) {
  return (4 - tier) * 1000 - rank;
}

/**
 * Creates the planned queue from the ranked keyword list. Safe to run daily:
 * a seed keyword is only ever added once, and slugs that are no longer active
 * translators are ignored so the blog never promotes a retired page.
 */
export async function ensureSeedTopics(activeTranslatorSlugs: Set<string>) {
  return mutateBlogTopics((topics) => {
    const known = new Set(topics.filter((topic) => topic.source === "SEED").map((topic) => topic.keyword));
    const now = new Date().toISOString();
    const created: BlogTopic[] = [];
    for (const seed of BLOG_SEED_KEYWORDS) {
      if (seed.sensitive || known.has(seed.keyword) || !activeTranslatorSlugs.has(seed.slug)) continue;
      created.push({
        id: randomUUID(),
        keyword: seed.keyword,
        intent: INTENT_ROTATION[seed.rank % INTENT_ROTATION.length],
        translatorSlug: seed.slug,
        priority: seedTopicPriority(seed.tier, seed.rank),
        source: "SEED",
        status: "PLANNED",
        notes: null,
        attempts: 0,
        lastError: null,
        postSlug: null,
        createdAt: now,
        updatedAt: now,
      });
    }
    return { topics: [...topics, ...created], result: created.length };
  });
}

export async function addManualTopic(input: {
  keyword: string;
  translatorSlug: string | null;
  notes: string | null;
  intent?: BlogIntent;
}) {
  return mutateBlogTopics((topics) => {
    const now = new Date().toISOString();
    const topic: BlogTopic = {
      id: randomUUID(),
      keyword: input.keyword.trim().slice(0, 140),
      intent: input.intent || "explainer",
      translatorSlug: input.translatorSlug,
      priority: 100_000,
      source: "MANUAL",
      status: "IN_PROGRESS",
      notes: input.notes?.trim().slice(0, 600) || null,
      attempts: 0,
      lastError: null,
      postSlug: null,
      createdAt: now,
      updatedAt: now,
    };
    return { topics: [...topics, topic], result: topic };
  });
}

/** Next topic to write, honouring priority and the per-translator cooldown. */
export async function pickNextTopic(now = new Date()): Promise<BlogTopic | null> {
  const [topics, posts] = await Promise.all([listBlogTopics(), listBlogPosts()]);
  const cutoff = now.getTime() - TRANSLATOR_COOLDOWN_DAYS * 86_400_000;
  const recentlyCovered = new Set(
    posts
      .filter((post) => post.translatorSlug && post.publishedAt && new Date(post.publishedAt).getTime() > cutoff)
      .map((post) => post.translatorSlug as string),
  );
  const candidates = topics
    .filter((topic) => topic.status === "PLANNED" && topic.attempts < MAX_ATTEMPTS)
    .sort((a, b) => b.priority - a.priority || a.createdAt.localeCompare(b.createdAt));
  return (
    candidates.find((topic) => topic.source === "MANUAL") ||
    candidates.find((topic) => !topic.translatorSlug || !recentlyCovered.has(topic.translatorSlug)) ||
    null
  );
}

export async function updateTopic(id: string, patch: Partial<BlogTopic>) {
  await mutateBlogTopics((topics) => ({
    topics: topics.map((topic) => (topic.id === id ? { ...topic, ...patch, updatedAt: new Date().toISOString() } : topic)),
    result: undefined,
  }));
}

/** Gives topics that failed on a since-fixed bug another full set of attempts. */
export async function requeueFailedTopics() {
  return mutateBlogTopics((topics) => {
    let count = 0;
    const next = topics.map((topic) => {
      if (topic.status !== "FAILED") return topic;
      count += 1;
      return { ...topic, status: "PLANNED" as const, attempts: 0, lastError: null, updatedAt: new Date().toISOString() };
    });
    return { topics: next, result: count };
  });
}

export async function skipTopic(id: string) {
  await updateTopic(id, { status: "SKIPPED" });
}
