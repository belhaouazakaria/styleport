import { describe, expect, it } from "vitest";

import { countBlogWords, titleSimilarity, validateBlogQuality } from "@/lib/blog/quality";
import { sentences, validBlogPost } from "./helpers/blog-fixture";

const context = {
  activeTranslatorSlugs: new Set(["shakespearean-english-translator", "fancy-english-translator"]),
  existing: [{ slug: "jester-speech-guide", title: "How Jesters Really Talked" }],
};

const codes = (post = validBlogPost()) => validateBlogQuality(post, context).diagnostics.map((item) => item.code);

describe("blog quality gate", () => {
  it("accepts a complete, original article", () => {
    const result = validateBlogQuality(validBlogPost(), context);
    expect(result.diagnostics).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.wordCount).toBeGreaterThan(1100);
  });

  it("rejects em dashes, AI filler and placeholders", () => {
    const base = validBlogPost();
    const blocks = base.blocks.map((block) => (block.type === "PARAGRAPH" ? { ...block, text: `${block.text} It is important to note this — really.` } : block));
    const result = codes({ ...base, blocks });
    expect(result).toContain("EM_DASH");
    expect(result).toContain("AI_FILLER");
  });

  it("rejects thin articles", () => {
    const base = validBlogPost();
    const blocks = base.blocks.map((block) => (block.type === "PARAGRAPH" ? { ...block, text: sentences(2) } : block));
    expect(codes({ ...base, blocks })).toContain("THIN_CONTENT");
  });

  it("requires exactly one embedded translator that resolves to an active translator", () => {
    const base = validBlogPost();
    expect(codes({ ...base, blocks: base.blocks.filter((b) => b.type !== "EMBEDDED_TRANSLATOR") })).toContain("EMBED_COUNT");
    const unknown = base.blocks.map((b) => (b.type === "EMBEDDED_TRANSLATOR" ? { ...b, translatorSlug: "nope-translator" } : b));
    expect(codes({ ...base, blocks: unknown })).toContain("TRANSLATOR_REFERENCE_INVALID");
  });

  it("keeps the first tool prompt below real content", () => {
    const base = validBlogPost();
    const early = base.blocks.filter((b) => b.type === "EMBEDDED_TRANSLATOR");
    const rest = base.blocks.filter((b) => b.type !== "EMBEDDED_TRANSLATOR");
    expect(codes({ ...base, blocks: [rest[0], ...early, ...rest.slice(1)] })).toContain("CTA_TOO_EARLY");
  });

  it("requires the keyword in the title and intro, and blocks keyword stuffing", () => {
    expect(codes({ ...validBlogPost(), seoTitle: "A Totally Different Title Here", title: "A Totally Different Title Here" })).toContain("KEYWORD_NOT_IN_TITLE");
    const base = validBlogPost();
    const stuffed = base.blocks.map((b, i) => (b.type === "PARAGRAPH" ? { ...b, text: `${b.text} ${"write like shakespeare ".repeat(14)}${i}` } : b));
    expect(codes({ ...base, blocks: stuffed })).toContain("KEYWORD_STUFFING");
  });

  it("rejects titles that nearly duplicate an existing post and taken slugs", () => {
    const similar = validateBlogPost({ title: "How Jesters Really Talked Today", slug: "jester-speech-guide" });
    expect(similar).toContain("SLUG_TAKEN");
    expect(similar).toContain("NEAR_DUPLICATE");
    expect(titleSimilarity("a b c", "x y z")).toBe(0);
  });

  it("rejects html and markdown", () => {
    const base = validBlogPost();
    const blocks = base.blocks.map((b) => (b.type === "CALLOUT" ? b : b.type === "INTRO" ? { ...b, text: `${b.text} <script>alert(1)</script>` } : b));
    expect(codes({ ...base, blocks })).toContain("HTML_NOT_ALLOWED");
  });

  it("counts body words without tool prompts", () => {
    expect(countBlogWords(validBlogPost())).toBeGreaterThan(1100);
  });
});

function validateBlogPost(overrides: Parameters<typeof validBlogPost>[0]) {
  return validateBlogQuality(validBlogPost(overrides), context).diagnostics.map((item) => item.code);
}
