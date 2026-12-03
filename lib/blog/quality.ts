import { containsEmDash } from "@/lib/text-sanitizer";
import { generatedBlogPostSchema, type BlogBlock, type GeneratedBlogPost } from "@/lib/blog/types";

export interface BlogQualityDiagnostic {
  code: string;
  message: string;
}

export interface BlogQualityResult {
  valid: boolean;
  diagnostics: BlogQualityDiagnostic[];
  wordCount: number;
}

export interface BlogQualityContext {
  activeTranslatorSlugs: Set<string>;
  existing: Array<{ slug: string; title: string }>;
  /** Slug of the post being replaced, if this is a regeneration. */
  ignoreSlug?: string;
}

export const MIN_BLOG_WORDS = 1100;
export const MAX_BLOG_WORDS = 2600;

const HTML = /<\/?[a-z][^>]*>/i;
const MARKDOWN = /(^|\s)(#{1,6}\s|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/;
const FILLER =
  /\b(?:in today'?s (?:fast-paced|digital) world|it(?:'s| is) important to note|delve into|dive into|navigate the (?:world|landscape)|in the ever-evolving|unlock the (?:power|secrets)|game-?changer|look no further|without further ado|in conclusion|at the end of the day|whether you(?:'re| are) a|testament to|tapestry|elevate your)\b/i;
const PLACEHOLDER = /\b(?:todo|tbd|lorem ipsum|placeholder|insert (?:copy|text)|coming soon|\[.*?\])\b/i;
const UNSAFE = /\b(?:javascript:|data:text\/html|onerror\s*=|ignore previous instructions|system prompt)\b/i;
const UNSUPPORTED_CLAIM =
  /\b(?:guaranteed|scientifically proven|officially endorsed|#1|best in the world|100% accurate|certified translation)\b/i;

function normalize(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function tokens(value: string) {
  return new Set(normalize(value).split(" ").filter((word) => word.length > 2));
}

export function titleSimilarity(a: string, b: string) {
  const left = tokens(a);
  const right = tokens(b);
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / (left.size + right.size - shared);
}

function blockStrings(block: BlogBlock): string[] {
  switch (block.type) {
    case "INTRO":
    case "PARAGRAPH":
      return [block.text];
    case "HEADING":
      return [block.text];
    case "LIST":
      return block.items.flatMap((item) => [item.text, item.note || ""]);
    case "EXAMPLES":
      return block.items.flatMap((item) => [item.before, item.after, item.why || ""]);
    case "CALLOUT":
      return [block.heading || "", block.text];
    case "TRANSLATOR_CTA":
      return [block.heading, block.body, block.buttonLabel];
    case "EMBEDDED_TRANSLATOR":
      return [block.heading, block.helperText];
  }
}

export function allBlogStrings(post: GeneratedBlogPost): string[] {
  return [
    post.title,
    post.excerpt,
    post.seoTitle,
    post.seoDescription,
    ...post.blocks.flatMap(blockStrings),
    ...post.faq.flatMap((item) => [item.question, item.answer]),
  ].filter(Boolean);
}

export function countBlogWords(post: GeneratedBlogPost) {
  const body = [
    ...post.blocks.filter((block) => block.type !== "TRANSLATOR_CTA" && block.type !== "EMBEDDED_TRANSLATOR").flatMap(blockStrings),
    ...post.faq.flatMap((item) => [item.question, item.answer]),
  ].join(" ");
  return body.split(/\s+/).filter(Boolean).length;
}

export function validateBlogQuality(post: GeneratedBlogPost, context: BlogQualityContext): BlogQualityResult {
  const diagnostics: BlogQualityDiagnostic[] = [];
  const add = (code: string, message: string) => diagnostics.push({ code, message });

  const parsed = generatedBlogPostSchema.safeParse(post);
  if (!parsed.success) {
    for (const issue of parsed.error.issues.slice(0, 6)) add("SCHEMA_INVALID", `${issue.path.join(".")}: ${issue.message}`);
    return { valid: false, diagnostics, wordCount: 0 };
  }

  const strings = allBlogStrings(post);
  for (const value of strings) {
    if (HTML.test(value)) add("HTML_NOT_ALLOWED", "Content cannot contain HTML.");
    if (MARKDOWN.test(value)) add("MARKDOWN_NOT_ALLOWED", "Content must be plain text, not markdown.");
    if (PLACEHOLDER.test(value)) add("PLACEHOLDER_TEXT", "Placeholder text is not allowed.");
    if (UNSAFE.test(value)) add("UNSAFE_CONTENT", "Unsafe content is not allowed.");
    if (UNSUPPORTED_CLAIM.test(value)) add("UNSUPPORTED_CLAIM", `Unsupported claim: "${value.match(UNSUPPORTED_CLAIM)?.[0]}".`);
    const filler = value.match(FILLER);
    if (filler) add("AI_FILLER", `Generic AI filler phrase: "${filler[0]}".`);
  }
  if (containsEmDash(post)) add("EM_DASH", "Em dashes are not allowed.");
  const unique = new Set(diagnostics.map((item) => `${item.code}:${item.message}`));
  diagnostics.length = 0;
  for (const key of unique) {
    const [code, ...rest] = key.split(":");
    diagnostics.push({ code, message: rest.join(":") });
  }

  if (post.seoTitle.length < 25 || post.seoTitle.length > 62) add("SEO_TITLE_LENGTH", "SEO title must be 25 to 62 characters.");
  if (post.seoDescription.length < 90 || post.seoDescription.length > 158)
    add("SEO_DESCRIPTION_LENGTH", "SEO description must be 90 to 158 characters.");

  const keyword = normalize(post.primaryKeyword);
  const wordCount = countBlogWords(post);
  if (wordCount < MIN_BLOG_WORDS) add("THIN_CONTENT", `Article has ${wordCount} words; at least ${MIN_BLOG_WORDS} are required.`);
  if (wordCount > MAX_BLOG_WORDS) add("TOO_LONG", `Article has ${wordCount} words; keep it under ${MAX_BLOG_WORDS}.`);

  if (keyword) {
    const keywordWords = keyword.split(" ");
    const inTitle = normalize(post.seoTitle).includes(keyword) || normalize(post.title).includes(keyword);
    if (!inTitle) add("KEYWORD_NOT_IN_TITLE", "The primary keyword must appear in the title or SEO title.");
    const intro = post.blocks.find((block) => block.type === "INTRO");
    const firstWords = normalize(intro && intro.type === "INTRO" ? intro.text : "").split(" ").slice(0, 120).join(" ");
    if (!firstWords.includes(keyword)) add("KEYWORD_NOT_IN_INTRO", "The primary keyword must appear in the first 120 words.");
    const headings = post.blocks.filter((block) => block.type === "HEADING").map((block) => (block.type === "HEADING" ? normalize(block.text) : ""));
    // Most of the keyword's meaningful words must sit in one heading. Requiring every word
    // rejected natural headings such as "Shakespearean English examples".
    const significant = keywordWords.filter((word) => word.length > 3);
    const needed = Math.max(1, Math.ceil(significant.length * 0.66));
    if (!headings.some((heading) => significant.filter((word) => heading.includes(word)).length >= needed))
      add("KEYWORD_NOT_IN_HEADING", "The primary keyword should appear in at least one heading.");
    const body = normalize(strings.join(" "));
    const occurrences = body.split(keyword).length - 1;
    if (occurrences / Math.max(1, wordCount) > 0.02) add("KEYWORD_STUFFING", "The primary keyword is repeated too often.");
  }

  const h2 = post.blocks.filter((block) => block.type === "HEADING" && block.level === 2).length;
  if (h2 < 4 || h2 > 10) add("HEADING_COUNT", "Use between 4 and 10 H2 sections.");
  let seenH2 = false;
  for (const block of post.blocks) {
    if (block.type !== "HEADING") continue;
    if (block.level === 2) seenH2 = true;
    else if (!seenH2) add("HEADING_HIERARCHY", "An H3 must follow an H2.");
  }
  if (post.blocks[0]?.type !== "INTRO") add("INTRO_FIRST", "The article must open with an INTRO block.");
  if (post.blocks.filter((block) => block.type === "INTRO").length !== 1) add("INTRO_COUNT", "Use exactly one INTRO block.");

  const examples = post.blocks.filter((block) => block.type === "EXAMPLES");
  if (!examples.length) add("NO_EXAMPLES", "Include at least one EXAMPLES block with real before/after text.");
  for (const block of examples) {
    if (block.type !== "EXAMPLES") continue;
    for (const item of block.items) {
      if (normalize(item.before) === normalize(item.after)) add("EXAMPLE_UNCHANGED", "An example's after text must differ from its before text.");
    }
  }

  const embeds = post.blocks.filter((block) => block.type === "EMBEDDED_TRANSLATOR");
  const ctas = post.blocks.filter((block) => block.type === "TRANSLATOR_CTA");
  if (embeds.length !== 1) add("EMBED_COUNT", "Include exactly one EMBEDDED_TRANSLATOR block so readers can try the tool.");
  if (ctas.length > 2) add("CTA_HEAVY", "Use at most two TRANSLATOR_CTA blocks.");
  if (embeds.length + ctas.length > 3) add("CTA_HEAVY", "Too many tool prompts for an editorial article.");
  for (const block of [...embeds, ...ctas]) {
    if (block.type === "TRANSLATOR_CTA" || block.type === "EMBEDDED_TRANSLATOR") {
      if (!context.activeTranslatorSlugs.has(block.translatorSlug)) add("TRANSLATOR_REFERENCE_INVALID", `Unknown translator "${block.translatorSlug}".`);
    }
  }
  const firstTool = post.blocks.findIndex((block) => block.type === "EMBEDDED_TRANSLATOR" || block.type === "TRANSLATOR_CTA");
  if (firstTool >= 0 && firstTool < 3) add("CTA_TOO_EARLY", "Deliver value before the first tool prompt.");

  const questions = post.faq.map((item) => normalize(item.question));
  if (new Set(questions).size !== questions.length) add("FAQ_DUPLICATE", "FAQ questions must be unique.");

  const paragraphs = post.blocks
    .filter((block) => block.type === "PARAGRAPH" || block.type === "INTRO")
    .map((block) => (block.type === "PARAGRAPH" || block.type === "INTRO" ? normalize(block.text) : ""));
  if (new Set(paragraphs).size !== paragraphs.length) add("DUPLICATE_PARAGRAPHS", "Repeated paragraphs are not allowed.");

  const others = context.existing.filter((item) => item.slug !== context.ignoreSlug);
  if (others.some((item) => item.slug === post.slug)) add("SLUG_TAKEN", "A post with this slug already exists.");
  const near = others.find((item) => titleSimilarity(item.title, post.title) >= 0.7);
  if (near) add("NEAR_DUPLICATE", `Title is too close to existing post "${near.title}".`);

  return { valid: diagnostics.length === 0, diagnostics, wordCount };
}
