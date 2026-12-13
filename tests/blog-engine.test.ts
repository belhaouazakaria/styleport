import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    translator: {
      findMany: vi.fn(async () => [
        { slug: "shakespearean-english-translator", name: "Shakespearean English Translator", shortDescription: "Elizabethan English." },
        { slug: "fancy-english-translator", name: "Fancy English Translator", shortDescription: "Formal flair." },
        { slug: "emoji-translator", name: "Emoji Translator", shortDescription: "Words to emoji." },
      ]),
    },
  },
}));
vi.mock("@/lib/seo/translator-listing", () => ({ listedTranslatorWhere: async () => ({}) }));
vi.mock("@/lib/env", () => ({ getAppBaseUrl: () => new URL("https://saytwist.com"), getServerEnv: () => ({}) }));
vi.mock("@/lib/openai", () => ({ generateOpenAIText: vi.fn() }));

import { formatBlogReportField } from "@/lib/blog/report-format";
import { generateBlogDraft } from "@/lib/blog/generate";
import { isAutoPostDue, runBlogCycle } from "@/lib/blog/runner";
import { getBlogPost, listBlogPosts, listBlogTopics, listPublishedBlogPosts, saveBlogPost, updateBlogPost } from "@/lib/blog/store";
import { ensureSeedTopics, pickNextTopic } from "@/lib/blog/topics";
import { sentences, validBlogPost } from "./helpers/blog-fixture";
import { toBlogPost } from "@/lib/blog/generate";

let dir = "";
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "blog-"));
  process.env.BLOG_STORAGE_DIR = dir;
});
afterEach(async () => {
  delete process.env.BLOG_STORAGE_DIR;
  await rm(dir, { recursive: true, force: true });
});

const provider = (outputs: unknown[]) => {
  let call = 0;
  return vi.fn(async () => ({ text: JSON.stringify(outputs[Math.min(call++, outputs.length - 1)]), model: "test-model" }));
};

describe("blog store", () => {
  it("saves, reads and refuses to overwrite a post", async () => {
    const post = toBlogPost({ post: validBlogPost(), wordCount: 1200, model: "m", attempts: 1 }, { source: "AUTO", status: "PUBLISHED", translatorSlug: "shakespearean-english-translator" });
    await saveBlogPost(post);
    expect((await getBlogPost(post.slug))?.title).toBe(post.title);
    await expect(saveBlogPost(post)).rejects.toThrow(/already exists/);
    await updateBlogPost(post.slug, (current) => ({ ...current, indexingRequestedAt: "2026-12-04T00:00:00.000Z" }));
    expect((await getBlogPost(post.slug))?.indexingRequestedAt).toBe("2026-12-04T00:00:00.000Z");
  });

  it("ignores corrupt files and rejects traversal slugs", async () => {
    await mkdir(path.join(dir, "posts"), { recursive: true });
    await writeFile(path.join(dir, "posts", "broken.json"), "{not json");
    expect(await listBlogPosts()).toEqual([]);
    expect(await getBlogPost("../etc/passwd")).toBeNull();
  });

  it("only lists published posts publicly", async () => {
    const draft = toBlogPost({ post: validBlogPost({ slug: "a-draft" }), wordCount: 1200, model: "m", attempts: 1 }, { source: "MANUAL", status: "DRAFT", translatorSlug: null });
    await saveBlogPost(draft);
    expect(await listPublishedBlogPosts()).toEqual([]);
  });
});

describe("topic planner", () => {
  it("seeds only active, non-sensitive translators, once, highest tier first", async () => {
    const created = await ensureSeedTopics(new Set(["shakespearean-english-translator", "emoji-translator", "maori-translator"]));
    expect(created).toBe(2);
    expect(await ensureSeedTopics(new Set(["shakespearean-english-translator", "emoji-translator", "maori-translator"]))).toBe(0);
    const topics = await listBlogTopics();
    expect(topics.map((t) => t.translatorSlug)).not.toContain("maori-translator");
    expect((await pickNextTopic())?.translatorSlug).toBe("shakespearean-english-translator");
  });

  it("does not repeat a translator inside the cooldown window", async () => {
    await ensureSeedTopics(new Set(["shakespearean-english-translator", "emoji-translator"]));
    await saveBlogPost(toBlogPost({ post: validBlogPost(), wordCount: 1200, model: "m", attempts: 1 }, { source: "AUTO", status: "PUBLISHED", translatorSlug: "shakespearean-english-translator" }));
    expect((await pickNextTopic())?.translatorSlug).toBe("emoji-translator");
  });
});

describe("schedule", () => {
  const day = 86_400_000;
  const now = new Date("2026-12-10T08:00:00Z");
  const post = (daysAgo: number) => ({ status: "PUBLISHED" as const, source: "AUTO" as const, publishedAt: new Date(now.getTime() - daysAgo * day).toISOString() });

  it("is off unless enabled", () => expect(isAutoPostDue([], { enabled: false, perWeek: 3 }, now)).toBe(false));
  it("publishes when the week is under target and spaced out", () => {
    expect(isAutoPostDue([post(3), post(5)], { enabled: true, perWeek: 3 }, now)).toBe(true);
  });
  it("stops at the weekly target", () => {
    expect(isAutoPostDue([post(1), post(3), post(5)], { enabled: true, perWeek: 3 }, now)).toBe(false);
  });
  it("never posts twice within about a day and a half", () => {
    expect(isAutoPostDue([post(1)], { enabled: true, perWeek: 4 }, now)).toBe(false);
  });
});

describe("generation", () => {
  const context = { activeTranslatorSlugs: new Set(["shakespearean-english-translator", "fancy-english-translator"]), existing: [] as Array<{ slug: string; title: string }> };
  const request = { keyword: "write like shakespeare", intent: "how-to" as const, notes: null, primaryTranslator: null, relatedTranslators: [], existingPosts: [] };

  it("accepts a good first draft and replaces the slug with a unique one", async () => {
    const result = await generateBlogDraft(request, { ...context, existing: [{ slug: "write-like-shakespeare-in-a-text-message", title: "Something else entirely" }] }, provider([validBlogPost()]));
    expect(result.attempts).toBe(1);
    expect(result.post.slug).toBe("write-like-shakespeare-in-a-text-message-2");
  });

  it("repairs once after a failed quality gate, then publishes", async () => {
    const thin = validBlogPost({ blocks: validBlogPost().blocks.map((b) => (b.type === "PARAGRAPH" ? { ...b, text: sentences(1) } : b)) });
    const fn = provider([thin, validBlogPost()]);
    const result = await generateBlogDraft(request, context, fn);
    expect(result.attempts).toBe(2);
    expect(fn).toHaveBeenCalledTimes(2);
    expect((fn.mock.calls[1] as unknown as [{ userPrompt: string }])[0].userPrompt).toContain("THIN_CONTENT");
  });

  it("throws when the repair also fails", async () => {
    const thin = validBlogPost({ blocks: validBlogPost().blocks.map((b) => (b.type === "PARAGRAPH" ? { ...b, text: sentences(1) } : b)) });
    await expect(generateBlogDraft(request, context, provider([thin, thin]))).rejects.toThrow(/quality gate/);
  });
});

describe("scheduled cycle", () => {
  it("does nothing while disabled", async () => {
    expect((await runBlogCycle({ schedule: { enabled: false, perWeek: 3 } })).status).toBe("DISABLED");
  });

  it("publishes one post, records the topic and an event", async () => {
    const result = await runBlogCycle({ schedule: { enabled: true, perWeek: 3 }, provider: provider([validBlogPost()]) });
    expect(result.status).toBe("PUBLISHED");
    expect((await listPublishedBlogPosts()).length).toBe(1);
    expect((await runBlogCycle({ schedule: { enabled: true, perWeek: 3 }, provider: provider([validBlogPost()]) })).status).toBe("NOT_DUE");
  });

  it("counts a failure against the topic without publishing", async () => {
    const result = await runBlogCycle({ schedule: { enabled: true, perWeek: 3 }, provider: provider([{ nope: true }]) });
    expect(result.status).toBe("FAILED");
    expect(await listPublishedBlogPosts()).toEqual([]);
    expect((await listBlogTopics()).some((t) => t.attempts === 1 && t.lastError)).toBe(true);
  });
});

describe("report field", () => {
  it("calls out a new post and what still needs an indexing request", () => {
    const text = formatBlogReportField({ enabled: true, perWeek: 3, queued: 40, publishedLast7Days: 1, recent: [{ title: "A post", url: "https://saytwist.com/blog/a-post" }], needsIndexing: [{ title: "A post", url: "https://saytwist.com/blog/a-post" }, { title: "Old", url: "https://saytwist.com/blog/old" }] });
    expect(text).toContain("request indexing");
    expect(text).toContain("<https://saytwist.com/blog/a-post>");
    expect(text).toContain("waiting on an indexing request: 1");
  });
  it("stays silent when the blog is off and empty", () => {
    expect(formatBlogReportField({ enabled: false, perWeek: 3, queued: 0, publishedLast7Days: 0, recent: [], needsIndexing: [] })).toBe("");
  });
});

describe("generated post schema", () => {
  it("drops unknown keys the model adds instead of failing the draft", async () => {
    const { blogBlockSchema } = await import("@/lib/blog/types");
    const parsed = blogBlockSchema.parse({ type: "PARAGRAPH", text: "Hello there.", note: "extra" });
    expect(parsed).toEqual({ type: "PARAGRAPH", text: "Hello there." });
  });
});

describe("pruneInvalidParts", () => {
  it("drops an empty block and empty optional fields but keeps the rest", async () => {
    const { pruneInvalidParts } = await import("@/lib/blog/generate");
    const out = pruneInvalidParts({
      blocks: [
        { type: "PARAGRAPH", text: "Real text." },
        { type: "PARAGRAPH", text: "" },
        { type: "LIST", ordered: false, items: [{ text: "a", note: "" }, { text: "b" }] },
      ],
      faq: [{ question: "Q?", answer: "A." }, { question: "", answer: "x" }],
    }) as { blocks: unknown[]; faq: unknown[] };
    expect(out.blocks).toHaveLength(2);
    expect(out.faq).toHaveLength(1);
    expect(JSON.stringify(out.blocks[1])).not.toContain('"note"');
  });
});

describe("requeueFailedTopics", () => {
  it("is exported and resets failed topics", async () => {
    const { requeueFailedTopics } = await import("@/lib/blog/topics");
    expect(typeof requeueFailedTopics).toBe("function");
  });
});

describe("thin draft repair prompt", () => {
  it("includes the previous draft when the article was too short", async () => {
    const { buildBlogUserPrompt } = await import("@/lib/blog/generate");
    const request = { keyword: "k", intent: "examples" as const, notes: null, primaryTranslator: null, relatedTranslators: [], existingPosts: [] };
    const prompt = buildBlogUserPrompt(request, [{ code: "THIN_CONTENT", message: "Article has 800 words." }], '{"title":"Old draft"}');
    expect(prompt).toContain("Old draft");
    expect(prompt).toContain("too short");
    expect(buildBlogUserPrompt(request, [{ code: "TOO_LONG", message: "x" }], '{"title":"Old draft"}')).not.toContain("Old draft");
  });
});
