import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);

export const BLOG_AUTHOR_NAME = "SayTwist Editorial Team";
export const MAX_BLOG_BLOCKS = 40;

export const blogListItemSchema = z
  .object({ text: text(400), note: text(500).optional() })
  .strict();

export const blogExampleSchema = z
  .object({ before: text(400), after: text(500), why: text(500).optional() })
  .strict();

export const blogBlockSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("INTRO"), text: text(1200) }).strict(),
  z.object({ type: z.literal("PARAGRAPH"), text: text(1800) }).strict(),
  z
    .object({ type: z.literal("HEADING"), level: z.union([z.literal(2), z.literal(3)]), text: text(160) })
    .strict(),
  z.object({ type: z.literal("LIST"), ordered: z.boolean().default(false), items: z.array(blogListItemSchema).min(2).max(25) }).strict(),
  z.object({ type: z.literal("EXAMPLES"), items: z.array(blogExampleSchema).min(2).max(12) }).strict(),
  z.object({ type: z.literal("CALLOUT"), heading: text(120).optional(), text: text(800) }).strict(),
  z
    .object({
      type: z.literal("TRANSLATOR_CTA"),
      translatorSlug: text(80),
      heading: text(140),
      body: text(400),
      buttonLabel: text(60),
    })
    .strict(),
  z
    .object({
      type: z.literal("EMBEDDED_TRANSLATOR"),
      translatorSlug: text(80),
      heading: text(140),
      helperText: text(300),
    })
    .strict(),
]);

export type BlogBlock = z.infer<typeof blogBlockSchema>;

export const blogFaqSchema = z.object({ question: text(200), answer: text(900) }).strict();

/** What the model must return. Everything else on a post is added by the server. */
export const generatedBlogPostSchema = z
  .object({
    title: text(110),
    slug: text(80),
    excerpt: text(300),
    seoTitle: text(70),
    seoDescription: text(170),
    primaryKeyword: text(120),
    secondaryKeywords: z.array(text(120)).max(8).default([]),
    blocks: z.array(blogBlockSchema).min(6).max(MAX_BLOG_BLOCKS),
    faq: z.array(blogFaqSchema).min(3).max(8),
  })
  .strict();

export type GeneratedBlogPost = z.infer<typeof generatedBlogPostSchema>;

export const BLOG_STATUSES = ["PUBLISHED", "DRAFT", "ARCHIVED"] as const;
export type BlogStatus = (typeof BLOG_STATUSES)[number];
export type BlogSource = "AUTO" | "MANUAL";

export interface BlogPost extends GeneratedBlogPost {
  status: BlogStatus;
  source: BlogSource;
  author: string;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  /** Primary translator this article funnels readers into. */
  translatorSlug: string | null;
  wordCount: number;
  model: string | null;
  /** Set once the owner confirms a manual Search Console indexing request. */
  indexingRequestedAt: string | null;
}

export type BlogIntent =
  | "how-to"
  | "examples"
  | "explainer"
  | "phrases"
  | "comparison"
  | "history"
  | "use-cases";

export type BlogTopicStatus = "PLANNED" | "IN_PROGRESS" | "PUBLISHED" | "FAILED" | "SKIPPED";

export interface BlogTopic {
  id: string;
  keyword: string;
  intent: BlogIntent;
  translatorSlug: string | null;
  /** Higher runs first. Manual requests outrank the seeded plan. */
  priority: number;
  source: "SEED" | "MANUAL" | "SEARCH_CONSOLE";
  status: BlogTopicStatus;
  /** Optional working title or notes from the owner. */
  notes: string | null;
  attempts: number;
  lastError: string | null;
  postSlug: string | null;
  createdAt: string;
  updatedAt: string;
}
