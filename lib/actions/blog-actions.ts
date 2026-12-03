"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireAdmin } from "@/lib/permissions";
import { BLOG_STATUSES } from "@/lib/blog/types";
import { blogPostUrl, createManualBlogPost } from "@/lib/blog/runner";
import { getBlogPost, updateBlogPost } from "@/lib/blog/store";
import { skipTopic } from "@/lib/blog/topics";

export interface BlogActionResult {
  ok: boolean;
  message: string;
  url?: string;
}

const createSchema = z.object({
  keyword: z.string().trim().min(4).max(140),
  notes: z.string().trim().max(600).optional(),
  translatorSlug: z.string().trim().max(80).optional(),
  intent: z.enum(["how-to", "examples", "explainer", "phrases", "comparison", "history", "use-cases"]).default("explainer"),
  publish: z.boolean(),
});

function refresh() {
  revalidatePath("/blog");
  revalidatePath("/admin/blog");
  revalidatePath("/sitemap.xml");
}

export async function createBlogPostAction(input: z.input<typeof createSchema>): Promise<BlogActionResult> {
  await requireAdmin();
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "Enter a title or topic of at least 4 characters." };
  try {
    const post = await createManualBlogPost({
      keyword: parsed.data.keyword,
      notes: parsed.data.notes || null,
      translatorSlug: parsed.data.translatorSlug || null,
      intent: parsed.data.intent,
      publish: parsed.data.publish,
    });
    refresh();
    return {
      ok: true,
      message: post.status === "PUBLISHED" ? `Published "${post.title}". Request indexing in Search Console.` : `Saved "${post.title}" as a draft.`,
      url: blogPostUrl(post.slug),
    };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message.slice(0, 300) : "Could not generate the post." };
  }
}

export async function setBlogStatusAction(slug: string, status: string): Promise<BlogActionResult> {
  await requireAdmin();
  if (!(BLOG_STATUSES as readonly string[]).includes(status)) return { ok: false, message: "Unknown status." };
  const existing = await getBlogPost(slug);
  if (!existing) return { ok: false, message: "Post not found." };
  const now = new Date().toISOString();
  await updateBlogPost(slug, (post) => ({
    ...post,
    status: status as typeof post.status,
    publishedAt: status === "PUBLISHED" ? post.publishedAt || now : post.publishedAt,
  }));
  refresh();
  return { ok: true, message: `Post is now ${status.toLowerCase()}.`, url: blogPostUrl(slug) };
}

export async function markBlogIndexingRequestedAction(slug: string): Promise<BlogActionResult> {
  await requireAdmin();
  const existing = await getBlogPost(slug);
  if (!existing) return { ok: false, message: "Post not found." };
  await updateBlogPost(slug, (post) => ({ ...post, indexingRequestedAt: new Date().toISOString() }));
  refresh();
  return { ok: true, message: "Marked as requested." };
}

export async function skipBlogTopicAction(topicId: string): Promise<BlogActionResult> {
  await requireAdmin();
  await skipTopic(topicId);
  refresh();
  return { ok: true, message: "Topic skipped." };
}
